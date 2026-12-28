"""The node studio's Code node: a small HLSL compiler that turns a shader function into numpy steps.

compile_code(source) -> Code, or raises CodeError (message, line, col). Our own tokenizer, parser and type
checker; Python's eval and exec are never used, so code from anyone can only do arithmetic.

How it works: the parser makes a tree, and the Builder walks it once the way a GPU compiler would. Functions are
inlined and loops unrolled (their count must be known now), so what is left is a flat list of numpy calls over all
the LEDs of a strip. Anything that only depends on constants is worked out while compiling. Where LEDs take different
paths (if, return, break, continue) both paths run and `live`, a true/false value per LED, decides who keeps
which result.

A value is (base, n): base "f" float, "i" int, "b" bool; n 1..4 components. Arrays are () or (m,) for a scalar,
(n,) or (m, n) for a vector, like everywhere in graph.py. The language: docs/node-graph.md, "Code".
"""

import ctypes
import re
import sys
import threading

import numpy as np

MAX_SOURCE = 8000                                         # characters
MAX_STEPS = 4000                                          # numpy steps once loops and functions are unrolled
MAX_WORK = 20000                                          # expressions and statements visited while compiling
MAX_ROUNDS = 64                                           # rounds of one loop
MAX_DEPTH = 32                                            # brackets, blocks and else-ifs inside each other
MAX_INPUTS, MAX_OUTPUTS = 12, 4
MAX_COST = 100                                            # graph.py's COST_LIMIT: code that costs more by itself never runs
BASES = {"float": "f", "half": "f", "int": "i", "bool": "b"}
TYPE_RE = re.compile(r"(float|half|int|bool)([1-4]?)")
PIN = {1: "float", 2: "vec2", 3: "vec3"}

KEYWORDS = {"if", "else", "for", "while", "do", "return", "break", "continue", "static", "const", "in", "out", "inout",
            "void", "true", "false", "struct", "switch", "discard", "cbuffer", "uniform", "uint", "double"}
NOT_YET = {
    "struct": "structs aren't supported: use separate variables or out parameters",
    "switch": "switch isn't supported: use if / else", "discard": "discard isn't supported: return 0 for a dark LED",
    "cbuffer": "buffers aren't supported: make it a parameter of main, and it becomes a pin",
    "uniform": "uniform isn't needed: make it a parameter of main, and it becomes a pin",
    "uint": "uint isn't supported: use int", "double": "double isn't supported: use float",
}
HINTS = {
    "mix": "HLSL calls it lerp", "fract": "HLSL calls it frac", "mod": "HLSL calls it fmod",
    "inversesqrt": "HLSL calls it rsqrt", "mul": "matrices aren't supported: rotate with sin and cos",
    "vec2": "HLSL calls it float2", "vec3": "HLSL calls it float3", "vec4": "HLSL calls it float4",
    "ddx": "derivatives aren't supported", "ddy": "derivatives aren't supported", "fwidth": "derivatives aren't supported",
    **{k: "textures aren't supported: wire in a Video / Image node instead"
       for k in ("tex2D", "tex2Dlod", "tex1D", "texture", "texture2D", "Sample", "sampler", "Texture2D", "SamplerState",
                 "sampler2D")},
}


class CodeError(ValueError):
    work = 0                                              # how much compiling it took to get here

    def __init__(self, message, pos=(1, 1)):
        self.message, (self.line, self.col) = message, pos
        super().__init__(f"line {self.line}, column {self.col}: {message}")


# ------------------------------------------------------------------ tokens ----
_TOKEN = re.compile(r"""
    (?P<space>\s+|//[^\n]*|/\*.*?\*/)
  | (?P<num>(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[fFhH]?)
  | (?P<name>[A-Za-z_][A-Za-z0-9_]*)
  | (?P<op>\+\+|--|\+=|-=|\*=|/=|%=|==|!=|<=|>=|&&|\|\||<<|>>|[-+*/%<>=!?:;,.(){}\[\]&|^~])
""", re.X | re.S | re.A)


def _tokens(src):
    """[(kind, text, (line, col))], ending with ("end", "", pos)."""
    out, i, line, start = [], 0, 1, 0
    while i < len(src):
        pos = (line, i - start + 1)
        m = _TOKEN.match(src, i)
        if not m or m.group() == "/" and src.startswith("/*", i):
            if src.startswith("/*", i):
                raise CodeError("this comment never ends (*/ is missing)", pos)
            if src[i] == "#":
                raise CodeError("preprocessor lines (#define, #include) aren't supported: use static const float X = 1;", pos)
            raise CodeError(f"unexpected character {src[i]!r}", pos)
        text = m.group()
        if m.lastgroup == "num" and m.end() < len(src) and (src[m.end()].isalnum() or src[m.end()] == "_"):
            raise CodeError(f"'{text}{src[m.end()]}' is not a number", pos)
        if m.lastgroup != "space":
            out.append((m.lastgroup, text, pos))
        if "\n" in text:
            line += text.count("\n")
            start = i + text.rindex("\n") + 1
        i = m.end()
    out.append(("end", "", (line, len(src) - start + 1)))
    return out


# ------------------------------------------------------------------ parser ----
# expressions: (kind, pos, ...)   "num" value base | "var" name | "bin" op a b | "un" op a | "tern" c a b | "call" name
# args | "new" type args | "cast" type a | "dot" a names | "index" a i | "set" op target value | "step" op target prefix
_BINARY = [("||",), ("&&",), ("==", "!="), ("<", ">", "<=", ">="), ("+", "-"), ("*", "/", "%")]
_ASSIGN = ("=", "+=", "-=", "*=", "/=", "%=")


class Parser:
    def __init__(self, src):
        self.t, self.i = _tokens(src), 0
        self.functions, self.globals, self.depth = [], [], 0

    # -- helpers
    def deeper(self, parse):
        """parse(), one level further in. A fixed limit, so the same code always gives the same answer."""
        self.depth += 1
        if self.depth > MAX_DEPTH:
            raise CodeError(f"the code is nested too deeply (at most {MAX_DEPTH} levels)", self.pos)
        out = parse()
        self.depth -= 1
        return out

    @property
    def text(self):
        return self.t[self.i][1]

    @property
    def pos(self):
        return self.t[self.i][2]

    def ahead(self, k=1):
        return self.t[min(self.i + k, len(self.t) - 1)]

    def take(self):
        tok = self.t[self.i]
        self.i = min(self.i + 1, len(self.t) - 1)
        return tok

    def accept(self, text):
        if self.text == text and self.t[self.i][0] != "end":
            self.take()
            return True
        return False

    def expect(self, text, why=""):
        if not self.accept(text):
            # a missing ; belongs to the line it's missing on
            pos = self.pos
            if text == ";" and self.i:
                k, s, (line, col) = self.t[self.i - 1]
                pos = (line, col + len(s))
            raise CodeError(f"'{text}' is missing{why}" + (f" before '{self.text}'" if self.text else ""), pos)

    def name(self, what):
        kind, text, pos = self.t[self.i]
        if kind != "name":
            raise CodeError(f"{what} needs a name" + (f", not '{text}'" if text else ""), pos)
        if text in KEYWORDS or TYPE_RE.fullmatch(text):
            raise CodeError(f"'{text}' is an HLSL word and can't be a name", pos)
        self.take()
        return text

    def is_type(self, k=0):
        kind, text, _ = self.ahead(k)
        return kind == "name" and (TYPE_RE.fullmatch(text) is not None or text == "void")

    def type(self):
        kind, text, pos = self.t[self.i]
        if text in NOT_YET:
            raise CodeError(NOT_YET[text], pos)
        if re.fullmatch(r"(float|half|int|bool)[1-4]x[1-4]", text):
            raise CodeError("matrices aren't supported: rotate with sin and cos", pos)
        m = TYPE_RE.fullmatch(text) if kind == "name" else None
        if not m and text != "void":
            hint = HINTS.get(text)
            raise CodeError("a type is missing here (float, float2, float3...)" + (f", not '{text}'" if text else "")
                            + (f": {hint}" if hint else ""), pos)
        self.take()
        return (BASES[m[1]], int(m[2] or 1)) if m else None

    # -- program
    def program(self):
        while self.t[self.i][0] != "end":
            if self.accept(";"):
                continue
            const = False
            while self.text in ("static", "const"):
                const |= self.take()[1] == "const"
            pos = self.pos
            typ = self.type()
            npos, name = self.pos, self.name("a function or constant")
            if self.text == "(":
                self.functions.append(self.function(typ, name, npos))
            elif not const:
                raise CodeError("variables outside functions must be constants: static const float X = 1;", pos)
            else:
                self.globals.append(self.declare(typ, name, npos, True))
        return self

    def function(self, typ, name, pos):
        self.expect("(")
        params = []
        while not self.accept(")"):
            if params:
                self.expect(",", " between parameters")
            elif self.text == "void" and self.ahead()[1] == ")":
                self.take()
                continue
            way = "in"
            while self.text in ("in", "out", "inout", "const"):
                w = self.take()[1]
                way = way if w == "const" else w
            ppos = self.pos
            ptype = self.type()
            if ptype is None:
                raise CodeError("a parameter can't be void", ppos)
            ppos, pname = self.pos, self.name("a parameter")
            if self.text == "[":
                raise CodeError("arrays aren't supported", self.pos)
            if self.text == ":":
                raise CodeError("semantics on parameters aren't supported: a parameter named pos, uv or time gets that "
                                "value by itself", self.pos)
            default = self.ternary() if self.accept("=") else None
            if pname in [p[2] for p in params]:
                raise CodeError(f"two parameters are called '{pname}'", ppos)
            params.append((way, ptype, pname, default, ppos))
        if name == "main" and self.accept(":"):           # : SV_Target, from habit
            self.name("the semantic")
        if self.text != "{":
            raise CodeError(f"'{{' is missing after {name}(...)", self.pos)
        return dict(type=typ, name=name, params=params, body=self.block(), pos=pos)

    # -- statements: (kind, pos, ...)
    def block(self):
        pos = self.pos
        self.expect("{")
        body = []
        while not self.accept("}"):
            if self.t[self.i][0] == "end":
                raise CodeError("this '{' is never closed ('}' is missing)", pos)
            body.append(self.statement())
        return ("block", pos, body)

    def declare(self, typ, name, pos, const):
        """The rest of a declaration after its first name: -> ("decl", pos, type, [(name, value, pos)], const)."""
        if typ is None:
            raise CodeError("a variable can't be void", pos)
        out = []
        while True:
            if self.text == "[":
                raise CodeError("arrays aren't supported", self.pos)
            value = self.assign() if self.accept("=") else None
            if const and value is None:
                raise CodeError(f"the constant '{name}' needs a value", pos)
            out.append((name, value, pos))
            if not self.accept(","):
                break
            npos, name = self.pos, self.name("a variable")
            pos = npos
        self.expect(";")
        return ("decl", out[0][2], typ, out, const)

    def simple(self):
        """A declaration or an expression, with its semicolon."""
        pos, const = self.pos, False
        while self.text in ("const", "static"):
            self.take()
            const = True
        if const or self.is_type() and self.ahead()[0] == "name":
            typ = self.type()
            npos = self.pos
            return self.declare(typ, self.name("a variable"), npos, const)
        e = self.expressions()
        self.expect(";")
        return ("expr", pos, e)

    def expressions(self):
        out = [self.assign()]
        while self.accept(","):
            out.append(self.assign())
        return out

    def condition(self, what):
        self.expect("(", f" after {what}")
        c = self.assign()
        self.expect(")")
        return c

    def statement(self):
        return self.deeper(self._statement)

    def _statement(self):
        kind, text, pos = self.t[self.i]
        if text in NOT_YET and kind == "name":
            raise CodeError(NOT_YET[text], pos)
        if text == "{":
            return self.block()
        if self.accept(";"):
            return ("block", pos, [])
        if self.accept("if"):
            c = self.condition("if")
            a = self.statement()
            return ("if", pos, c, a, self.statement() if self.accept("else") else None)
        if self.accept("for"):
            self.expect("(", " after for")
            init = None if self.accept(";") else self.simple()
            cond = None if self.text == ";" else self.assign()
            self.expect(";")
            step = [] if self.text == ")" else self.expressions()
            self.expect(")")
            return ("loop", pos, init, cond, step, self.statement(), False)
        if self.accept("while"):
            c = self.condition("while")
            return ("loop", pos, None, c, [], self.statement(), False)
        if self.accept("do"):
            body = self.statement()
            self.expect("while", " after do { ... }")
            c = self.condition("while")
            self.expect(";")
            return ("loop", pos, None, c, [], body, True)
        if self.accept("return"):
            v = None if self.text == ";" else self.assign()
            self.expect(";")
            return ("return", pos, v)
        if text in ("break", "continue"):
            self.take()
            self.expect(";")
            return (text, pos)
        if text == "else":
            raise CodeError("this else has no if", pos)
        if kind == "name" and text not in KEYWORDS and self.ahead()[0] == "name" and not self.is_type():
            self.type()                                   # vec3 x, float3x3 m...: says what's wrong with the type
        return self.simple()

    # -- expressions
    def assign(self):
        return self.deeper(self._assign)

    def _assign(self):
        left = self.ternary()
        pos, op = self.pos, self.text
        if op in _ASSIGN:
            self.take()
            return ("set", pos, op[:-1], left, self.assign())
        return left

    def ternary(self):
        c = self.binary(0)
        pos = self.pos
        if not self.accept("?"):
            return c
        a = self.assign()
        self.expect(":", " in a ? b : c")
        return ("tern", pos, c, a, self.assign())

    def binary(self, level):
        if level == len(_BINARY):
            return self.unary()
        left = self.binary(level + 1)
        while self.text in _BINARY[level]:
            _, op, pos = self.take()
            left = ("bin", pos, op, left, self.binary(level + 1))
        if self.text in ("&", "|", "^", "<<", ">>"):
            raise CodeError(f"bit operators ({self.text}) aren't supported", self.pos)
        return left

    def unary(self):
        kind, text, _ = self.t[self.i]
        if text in ("-", "+", "!", "++", "--") or text == "(" and self.is_type(1) and self.ahead(2)[1] == ")":
            return self.deeper(self._unary)
        return self._unary()

    def _unary(self):
        kind, text, pos = self.t[self.i]
        if text in ("-", "+", "!"):
            self.take()
            return ("un", pos, text, self.unary())
        if text in ("++", "--"):
            self.take()
            return ("step", pos, text[0], self.unary(), True)
        if text == "~":
            raise CodeError("bit operators (~) aren't supported", pos)
        if text == "(" and self.is_type(1) and self.ahead(2)[1] == ")":
            self.take()
            typ = self.type()
            self.take()
            if typ is None:
                raise CodeError("nothing can be cast to void", pos)
            return ("cast", pos, typ, self.unary())
        return self.postfix(self.primary())

    def postfix(self, e):
        while True:
            pos = self.pos
            if self.accept("."):
                kind, text, p = self.take()
                if kind != "name":
                    raise CodeError("a swizzle like .x or .rgb is missing after the dot", p)
                if text in HINTS:
                    raise CodeError(HINTS[text], p)
                e = ("dot", p, e, text)
            elif self.accept("["):
                i = self.assign()
                self.expect("]")
                e = ("index", pos, e, i)
            elif self.text in ("++", "--"):
                e = ("step", pos, self.take()[1][0], e, False)
            else:
                return e

    def arguments(self):
        self.expect("(")
        args = []
        while not self.accept(")"):
            if args:
                self.expect(",", " or ')'")
            args.append(self.assign())
        return args

    def primary(self):
        kind, text, pos = self.t[self.i]
        if kind == "num":
            self.take()
            digits = text.rstrip("fFhH")
            if digits.isdigit() and digits == text:
                if len(digits) > 10 or int(digits) >= 2 ** 31:
                    raise CodeError(f"{text[:24]} is too big for an int: write it as {text[:12]}.0", pos)
                return ("num", pos, int(digits), "i")
            return ("num", pos, float(digits), "f")
        if self.accept("("):
            e = self.assign()
            self.expect(")")
            return e
        if kind == "name":
            if text in ("true", "false"):
                self.take()
                return ("num", pos, text == "true", "b")
            if self.is_type():
                typ = self.type()
                if self.text != "(":
                    raise CodeError(f"'(' is missing after {text}", self.pos)
                if typ is None:
                    raise CodeError("void has no value", pos)
                return ("new", pos, typ, self.arguments())
            if text in NOT_YET:
                raise CodeError(NOT_YET[text], pos)
            if text in KEYWORDS:
                raise CodeError(f"'{text}' can't be used here", pos)
            self.take()
            if self.text == "(":
                return ("call", pos, text, self.arguments())
            return ("var", pos, text)
        raise CodeError(f"a value is missing before '{text}'" if text else "the code ends in the middle of something", pos)


# ------------------------------------------------------------------ numpy steps ----
def _int(x):
    return np.clip(np.nan_to_num(np.trunc(x), nan=0.0), -2147483648.0, 2147483647.0).astype(np.int32)


def _idiv(a, b):
    """int / int: towards zero, and 0 when dividing by 0."""
    a, b = np.asarray(a, np.int64), np.asarray(b, np.int64)
    q = np.abs(a) // np.where(b == 0, 1, np.abs(b))
    return np.where(b == 0, 0, np.where((a < 0) != (b < 0), -q, q)).astype(np.int32)


def _imod(a, b):
    return a - _idiv(a, b) * b


def _splat(x, k):
    x = np.asarray(x)
    out = np.empty(x.shape + (k,), x.dtype)
    out[...] = x[..., None]
    return out


def _widen(x):
    return np.asarray(x)[..., None]


def _joiner(sizes):
    """Scalars and vectors side by side in one vector."""
    def join(*parts):
        lead = ()
        for x, k in zip(parts, sizes):
            lead = lead or (np.shape(x) if k == 1 else x.shape[:-1])
        out, at = np.empty(lead + (sum(sizes),), np.asarray(parts[0]).dtype), 0
        for x, k in zip(parts, sizes):
            out[..., at if k == 1 else slice(at, at + k)] = x
            at += k
        return out
    return join


def _putter(comps):
    """(vector, new) -> the vector with those components replaced."""
    where = comps[0] if len(comps) == 1 else comps

    def put(old, new):
        lead = old.shape[:-1] or (np.shape(new) if len(comps) == 1 else new.shape[:-1])
        out = np.empty(lead + old.shape[-1:], old.dtype)
        out[...] = old
        out[..., where] = new
        return out
    return put


def _fmod(x, y):
    """HLSL's own formula. np.fmod takes hundreds of times longer when x is far bigger than y."""
    return x - y * np.trunc(x / y)


def _sign(x):
    return np.greater(x, 0).astype(np.int32) - np.less(x, 0)


def _smoothstep(a, b, x):
    t = np.fmin(np.fmax((x - a) / (b - a), 0.0), 1.0)     # (fmin, fmax: a == b gives a step, not NaN)
    return t * t * (3 - 2 * t)


def _cross(a, b):
    return np.stack([a[..., 1] * b[..., 2] - a[..., 2] * b[..., 1], a[..., 2] * b[..., 0] - a[..., 0] * b[..., 2],
                     a[..., 0] * b[..., 1] - a[..., 1] * b[..., 0]], -1)


def _dot(a, b):
    return (a * b).sum(-1)


def _len(a):
    return np.sqrt((a * a).sum(-1))


def _normalize(a):
    n = _len(a)[..., None]
    return a / np.where(n > 0, n, 1.0)


def _reflect(i, n):
    return i - 2 * _dot(n, i)[..., None] * n


ARITH = {"+": np.add, "-": np.subtract, "*": np.multiply, "/": np.divide, "%": _fmod}
INT_ARITH = {**ARITH, "/": _idiv, "%": _imod}
COMPARE = {"==": np.equal, "!=": np.not_equal, "<": np.less, ">": np.greater, "<=": np.less_equal, ">=": np.greater_equal}
# name: (arguments, function, keeps ints, cost); per component
EACH = {
    "sin": (1, np.sin, 0, 2), "cos": (1, np.cos, 0, 2), "tan": (1, np.tan, 0, 2), "asin": (1, np.arcsin, 0, 5),
    "acos": (1, np.arccos, 0, 5), "atan": (1, np.arctan, 0, 2), "sinh": (1, np.sinh, 0, 3), "cosh": (1, np.cosh, 0, 2),
    "tanh": (1, np.tanh, 0, 5), "atan2": (2, np.arctan2, 0, 4), "floor": (1, np.floor, 0, 1), "ceil": (1, np.ceil, 0, 1),
    "round": (1, np.round, 0, 1), "trunc": (1, np.trunc, 0, 1), "frac": (1, lambda x: x - np.floor(x), 0, 1.5),
    "fmod": (2, _fmod, 0, 3), "exp": (1, np.exp, 0, 2), "exp2": (1, np.exp2, 0, 2), "log": (1, np.log, 0, 5),
    "log2": (1, np.log2, 0, 5), "log10": (1, np.log10, 0, 5), "sqrt": (1, np.sqrt, 0, 1),
    "rsqrt": (1, lambda x: 1 / np.sqrt(x), 0, 1.5), "rcp": (1, lambda x: 1 / x, 0, 1), "pow": (2, np.power, 0, 8),
    "abs": (1, np.abs, 1, 1), "sign": (1, _sign, 1, 2), "min": (2, np.fmin, 1, 1), "max": (2, np.fmax, 1, 1),
    "clamp": (3, lambda x, a, b: np.fmin(np.fmax(x, a), b), 1, 2),
    "saturate": (1, lambda x: np.fmin(np.fmax(x, 0.0), 1.0), 0, 2),
    "lerp": (3, lambda a, b, t: a + (b - a) * t, 0, 2.5), "mad": (3, lambda a, b, c: a * b + c, 1, 2),
    "step": (2, lambda a, x: (x >= a).astype(float), 0, 1.5), "smoothstep": (3, _smoothstep, 0, 7),
    "radians": (1, np.radians, 0, 1), "degrees": (1, np.degrees, 0, 1),
}
# name: (arguments, function, components of the result (0 = like the arguments), components needed (0 = any vector), cost)
VECTOR = {"length": (1, _len, 1, 0, 7), "distance": (2, lambda a, b: _len(a - b), 1, 0, 8), "dot": (2, _dot, 1, 0, 6),
          "normalize": (1, _normalize, 0, 0, 16), "reflect": (2, _reflect, 0, 0, 15), "cross": (2, _cross, 3, 3, 12)}
# what a call costs however few LEDs there are, in plain numpy steps (1 for what isn't here)
CALLS = {"noise1": 20, "noise2": 23, "noise3": 26, "palette": 7, "hsv": 6, "int": 6, "int/": 6, "int%": 6, "cross": 4,
         "smoothstep": 3, "normalize": 3, "reflect": 2, "distance": 1.5, "sign": 1.5, "join": 1.5, "any": 1.5, "all": 1.5}


def _b_uv(c):
    v = c.tube / (c.tubes - 1) if c.tubes > 1 else 0.0
    return np.stack([c.u, np.full(c.m, v)], 1)


# name: (components, value from graph.Ctx, changes every frame)
BUILTINS = {
    "pos": (3, lambda c: c.coords, False), "uv": (2, _b_uv, False),
    "time": (1, lambda c: np.float64(c.time), True), "beats": (1, lambda c: np.float64(c.beats), True),
    "index": (1, lambda c: c.index, False), "leds": (1, lambda c: np.float64(c.n), False),
    "tube": (1, lambda c: np.float64(c.tube), False), "tubes": (1, lambda c: np.float64(c.tubes), False),
}
PER_LED = {"pos", "uv", "index"}
CONSTANTS = {"PI": np.pi, "TAU": 2 * np.pi}
FUNCTIONS = set(EACH) | set(VECTOR) | {"any", "all", "noise", "palette", "hsv"}


def _noise(x, k):
    import graph
    return graph._fbm(np.asarray(x)[..., None] if k == 1 else x, k, 1, 0.5, "gradient")


def _palette(c, x):
    import graph
    return graph._pal(c.lut_smooth, x)


def _hsv(h, s, v):
    import graph
    return graph._hsv2rgb(h, s, v)


# ------------------------------------------------------------------ builder ----
class V:
    """A value while compiling: its type, and either a constant or the step that makes it."""
    __slots__ = ("base", "n", "const", "fn", "args", "cost", "calls", "used")

    def __init__(self, base, n, const=None, fn=None, args=(), cost=0.0, calls=1):
        self.base, self.n, self.const, self.fn, self.args, self.cost = base, n, const, fn, args, cost
        self.calls, self.used = calls, False


class Var:
    __slots__ = ("base", "n", "value", "const", "live")

    def __init__(self, base, n, value, const, live):
        self.base, self.n, self.value, self.const, self.live = base, n, value, const, live


TRUE, FALSE = V("b", 1, np.True_), V("b", 1, np.False_)


def tname(base, n):
    return {"f": "float", "i": "int", "b": "bool"}[base] + (str(n) if n > 1 else "")


def _no(v):
    return v.const is not None and not v.const


def _yes(v):
    return v.const is not None and bool(v.const)


class Builder:
    def __init__(self):
        self.steps, self.work, self.at = [], 0, (1, 1)
        self.builtin, self.live = {}, TRUE
        self.calls, self.loops, self.free = [], [], frozenset()
        self.functions, self.scopes = {}, [{}]
        self.ctx = V("ctx", 1)

    def load(self, parsed):
        for f in parsed.functions:
            if f["name"] in FUNCTIONS:
                raise CodeError(f"'{f['name']}' is a built-in function: give yours another name", f["pos"])
            if f["name"] != "main" and any(p[3] for p in f["params"]):
                raise CodeError(f"only main's parameters can have a default, not {f['name']}()'s", f["pos"])
            same = self.functions.setdefault(f["name"], [])
            if any([p[1] for p in g["params"]] == [p[1] for p in f["params"]] for g in same):
                raise CodeError(f"there are two functions called '{f['name']}' with the same parameters", f["pos"])
            same.append(f)
        for g in parsed.globals:
            self.run(g)

    def tick(self, pos):
        self.work, self.at = self.work + 1, pos
        if self.work > MAX_WORK:
            raise CodeError("the code is too long once its loops and functions are unrolled", pos)

    # -- values
    def const(self, value, base):
        return V(base, 1, {"f": np.float64, "i": np.int32, "b": np.bool_}[base](value))

    def emit(self, fn, args, base, n, cost=1.0, pos=None, calls=1):
        if all(a.const is not None for a in args):        # known now: no step at run time
            self.work += int(cost / 4 + calls / 2)
            return V(base, n, np.asarray(fn(*(a.const for a in args)))[()])
        v = V(base, n, None, fn, tuple(args), cost * (0.6 + 0.4 * n), calls)
        self.steps.append(v)
        if len(self.steps) > MAX_STEPS:
            raise CodeError(f"the code is too long: more than {MAX_STEPS} steps once its loops and functions are unrolled",
                            pos or self.at)
        return v

    def base(self, v, base):
        if v.base == base:
            return v
        fn = {"b": lambda x: np.not_equal(x, 0), "f": lambda x: np.asarray(x).astype(float),
              "i": _int if v.base == "f" else lambda x: np.asarray(x).astype(np.int32)}[base]
        if base == "i" and v.base == "f":
            return self.emit(fn, [v], base, v.n, 5, calls=CALLS["int"])
        return self.emit(fn, [v], base, v.n, 0.7)

    def size(self, v, n):
        return v if v.n == n else self.emit(lambda x: _splat(x, n), [v], v.base, n, 3)

    def cast(self, v, base, n, pos, what="this"):
        if v is None:
            raise CodeError("this function is void: it has no value", pos)
        if v.n not in (1, n):
            raise CodeError(f"{what} needs a {tname(base, n)} but gets a {tname(v.base, v.n)}"
                            + (f": pick components with .{'xyzw'[:n]}" if n < v.n else f": build one with {tname(base, n)}(...)"), pos)
        return self.size(self.base(v, base), n)

    def wide(self, v, n):
        """A scalar for a step that numpy spreads over the n components of another argument: cheaper than size()."""
        return v if v.n == n or v.const is not None else self.emit(_widen, [v], v.base, n, 0)

    def match(self, vals, pos, what):
        """Ready for one step over all components (a scalar spreads over a vector)."""
        sizes = sorted({v.n for v in vals if v.n > 1})
        if len(sizes) > 1:
            raise CodeError(f"{what}: can't mix a {tname(vals[0].base, sizes[0])} and a {tname(vals[0].base, sizes[-1])}"
                            f" (use .{'xyzw'[:sizes[0]]})", pos)
        n = sizes[0] if sizes else 1
        return [self.wide(v, n) for v in vals], n

    def pick(self, c, a, b, pos):
        """c ? a : b per LED; a and b have the same type."""
        if c.const is not None and c.n == 1:
            return a if c.const else b
        if a is b:
            return a
        return self.emit(np.where, [self.wide(c, a.n), a, b], a.base, a.n, 1.5, pos)

    def both(self, a, b):
        if _no(a) or _no(b):
            return FALSE
        return b if _yes(a) or a is b else a if _yes(b) else self.emit(np.logical_and, [a, b], "b", 1, 0.5)

    def either(self, a, b):
        if _yes(a) or _yes(b):
            return TRUE
        return b if _no(a) or a is b else a if _no(b) else self.emit(np.logical_or, [a, b], "b", 1, 0.5)

    def truth(self, e, what):
        v = self.value(e)
        if v.n > 1:
            raise CodeError(f"{what} needs one true or false, not a {tname(v.base, v.n)}: use any() or all()", e[1])
        return self.base(v, "b")

    # -- variables
    def find(self, name):
        for s in reversed(self.scopes):
            if name in s:
                return s[name]
        return None

    def store(self, var, value, pos, name):
        if var.const:
            raise CodeError(f"'{name}' is a constant", pos)
        value = self.cast(value, var.base, var.n, pos, f"'{name}'")
        # every LED that can see the variable is here (or it's a loop's own counter): no need to pick
        var.value = value if self.live is var.live or var in self.free else self.pick(self.live, value, var.value, pos)

    def components(self, e, n):
        """Which components a swizzle or an index means."""
        if e[0] == "index":
            i = self.value(e[3])
            if i.const is None or i.n > 1 or i.base == "b":
                raise CodeError("the index must be a whole number known when compiling", e[1])
            if not 0 <= int(i.const) < n or i.base == "f" and i.const != int(i.const):
                raise CodeError(f"there is no component [{i.const}] (0 to {n - 1})", e[1])
            return [int(i.const)]
        for letters in ("xyzw", "rgba"):
            if len(e[3]) <= 4 and all(ch in letters[:n] for ch in e[3]):
                return [letters.index(ch) for ch in e[3]]
        raise CodeError(f"'.{e[3][:20]}' doesn't work on a {'float' + (str(n) if n > 1 else '')}: "
                        f"use {', '.join('xyzw'[:n])} or {', '.join('rgba'[:n])}", e[1])

    def extract(self, v, comps):
        if v.n == 1:
            return self.size(v, len(comps))
        if len(comps) == 1:
            i = comps[0]
            return self.emit(lambda x: x[..., i], [v], v.base, 1, 0.3)
        if comps == list(range(v.n)):
            return v
        return self.emit(lambda x: x[..., comps], [v], v.base, len(comps), 2)

    # a place: what an assignment writes to, (variable, its name, components or None for all of it). Worked out once
    # for each assignment, so the i++ in v[i++] += 1 runs once.
    def place(self, e, pos, write=True):
        self.tick(e[1])
        if e[0] == "var":
            var = self.find(e[2])
            if var is None:
                why = "is a built-in value and can't be changed: copy it to a variable" if e[2] in BUILTINS or \
                    e[2] in CONSTANTS else "doesn't exist: give it a type, like float " + e[2]
                raise CodeError(f"'{e[2]}' {why}", e[1])
            return var, e[2], None
        if e[0] not in ("dot", "index"):
            raise CodeError("only a variable can be changed", pos)
        var, name, inner = self.place(e[2], pos, write)
        inner = inner or list(range(var.n))
        comps = [inner[i] for i in self.components(e, len(inner))]
        if write and len(set(comps)) < len(comps):
            raise CodeError(f"'.{e[3]}' writes the same component twice", e[1])
        return var, name, comps if comps != list(range(var.n)) else None

    def fetch(self, place):
        var, _, comps = place
        return var.value if comps is None else self.extract(var.value, comps)

    def put(self, place, value, pos):
        """Write to a place; returns its new value."""
        var, name, comps = place
        if comps is None:
            self.store(var, value, pos, name)
            return var.value
        new = self.cast(value, var.base, len(comps), pos, "this")
        self.store(var, self.emit(_putter(comps), [var.value, new], var.base, var.n, 3 if len(comps) == 1 else 12, pos), pos, name)
        return new

    # -- expressions
    def value(self, e):
        v = self.eval(e)
        if v is None:
            raise CodeError("this function is void: it has no value", e[1])
        return v

    def eval(self, e):
        self.tick(e[1])
        return getattr(self, "e_" + e[0])(e)

    def e_num(self, e):
        return self.const(e[2], e[3])

    def e_var(self, e):
        name = e[2]
        var = self.find(name)
        if var is not None:
            return var.value
        if name in CONSTANTS:
            return self.const(CONSTANTS[name], "f")
        if name in BUILTINS:
            return self.read(name)
        hint = HINTS.get(name)
        raise CodeError(f"unknown name '{name}'" + (f": {hint}" if hint else ""), e[1])

    def read(self, name):
        n, fn, _ = BUILTINS[name]
        if name not in self.builtin:
            self.builtin[name] = self.emit(fn, [self.ctx], "f", n, 1)
        return self.builtin[name]

    def e_bin(self, e):
        # a + b + c + ... is a long tree to the left: walk it in a loop, not by recursion
        chain = []
        while e[0] == "bin":
            chain.append(e)
            e = e[3]
        v = self.value(e)
        for _, pos, op, _, right in reversed(chain):
            self.tick(pos)
            v = self.math(op, v, self.value(right), pos)
        return v

    def math(self, op, a, b, pos):
        (a, b), n = self.match([a, b], pos, f"'{op}'")
        if op in ("&&", "||"):
            return self.emit(np.logical_and if op == "&&" else np.logical_or, [self.base(a, "b"), self.base(b, "b")], "b", n, 0.5, pos)
        base = "f" if "f" in (a.base, b.base) else "i"
        a, b = self.base(a, base), self.base(b, base)
        if op in COMPARE:
            return self.emit(COMPARE[op], [a, b], "b", n, 1, pos)
        cost = {"%": 3}.get(op, 1) if base == "f" else {"/": 7, "%": 9}.get(op, 1)
        return self.emit((ARITH if base == "f" else INT_ARITH)[op], [a, b], base, n, cost, pos,
                         CALLS.get("int" + op, 1) if base == "i" else 1)

    def e_un(self, e):
        v = self.value(e[3])
        if e[2] == "!":
            return self.emit(np.logical_not, [self.base(v, "b")], "b", v.n, 0.5, e[1])
        if v.base == "b":
            v = self.base(v, "i")
        return v if e[2] == "+" else self.emit(np.negative, [v], v.base, v.n, 0.8, e[1])

    def e_tern(self, e):
        c, a, b = self.value(e[2]), self.value(e[3]), self.value(e[4])
        c = self.base(c, "b")
        base = max(a.base, b.base, key="bif".index)
        n = self.match([a, b], e[1], "? :")[1]
        a, b = self.size(self.base(a, base), n), self.size(self.base(b, base), n)
        if c.n > 1 and c.n != n:
            if n > 1:
                raise CodeError(f"? : needs a bool{n} or one bool, not a bool{c.n}", e[1])
            a, b, n = self.size(a, c.n), self.size(b, c.n), c.n
        return self.pick(c, a, b, e[1])

    def e_cast(self, e):
        (base, n), v = e[2], self.value(e[3])
        if v.n > n:                                       # an explicit cast may drop components
            v = self.extract(v, list(range(n)))
        return self.cast(v, base, n, e[1], "the cast")

    def e_new(self, e):
        (base, n), vals = e[2], [self.value(a) for a in e[3]]
        total = sum(v.n for v in vals)
        if len(vals) == 1 and total == 1:
            return self.size(self.base(vals[0], base), n)
        if total != n:
            raise CodeError(f"{tname(base, n)}(...) needs {n} component{'s' if n > 1 else ''}, not {total}", e[1])
        vals = [self.base(v, base) for v in vals]
        if len(vals) == 1:
            return vals[0]
        return self.emit(_joiner([v.n for v in vals]), vals, base, n, 5, e[1], CALLS["join"])

    def e_dot(self, e):
        v = self.value(e[2])
        return self.extract(v, self.components(e, v.n))

    e_index = e_dot

    def e_set(self, e):
        _, pos, op, target, right = e
        v = self.value(right)
        place = self.place(target, pos)
        return self.put(place, self.math(op, self.fetch(place), v, pos) if op else v, pos)

    def e_step(self, e):
        _, pos, op, target, prefix = e
        place = self.place(target, pos)
        old = self.fetch(place)
        new = self.put(place, self.math(op, old, self.const(1, "i"), pos), pos)
        return new if prefix else old

    def e_call(self, e):
        _, pos, name, argx = e
        if name in self.functions:
            return self.call(name, argx, pos)
        if name not in FUNCTIONS:
            hint = HINTS.get(name)
            raise CodeError(f"unknown function '{name}'" + (f": {hint}" if hint else ""), pos)
        args = [self.value(a) for a in argx]

        def need(k):
            if len(args) != k:
                raise CodeError(f"{name}() takes {k} value{'s' if k > 1 else ''}, not {len(args)}", pos)

        if name in EACH:
            k, fn, ints, cost = EACH[name]
            need(k)
            base = "i" if ints and all(a.base != "f" for a in args) else "f"
            args, n = self.match([self.base(a, base) for a in args], pos, f"{name}()")
            return self.emit(fn, args, "i" if name == "sign" else base, n, cost, pos, CALLS.get(name, 1))
        if name in VECTOR:
            k, fn, out, only, cost = VECTOR[name]
            need(k)
            args = [self.base(a, "f") for a in args]
            if only:                                      # cross() reads the components one by one
                if any(a.n not in (1, only) for a in args):
                    raise CodeError(f"{name}() needs float{only} values", pos)
                args = [self.size(a, only) for a in args]
            args, n = self.match(args, pos, f"{name}()")
            if n == 1:                                    # HLSL allows length(x) of one number
                one = {"length": np.abs, "distance": lambda a, b: np.abs(a - b), "dot": np.multiply,
                       "normalize": np.sign, "reflect": lambda i, m: i - 2 * m * i * m}[name]
                return self.emit(one, args, "f", 1, 2, pos)
            return self.emit(fn, args, "f", out or n, cost / (0.6 + 0.4 * (out or n)), pos, CALLS.get(name, 1))
        if name in ("any", "all"):
            need(1)
            v = self.base(args[0], "b")
            fn = np.any if name == "any" else np.all
            return v if v.n == 1 else self.emit(lambda x: fn(x, -1), [v], "b", 1, 4, pos, CALLS[name])
        if name == "noise":
            need(1)
            v, k = self.base(args[0], "f"), args[0].n
            if k > 3:
                raise CodeError("noise() takes a float, float2 or float3", pos)
            return self.emit(lambda x: _noise(x, k), [v], "f", 1, {1: 25, 2: 85, 3: 275}[k], pos, CALLS[f"noise{k}"])
        if name == "palette":
            need(1)
            v = self.cast(args[0], "f", 1, pos, "palette()")
            return self.emit(_palette, [self.ctx, v], "f", 3, 20, pos, CALLS[name])
        need(3)                                           # hsv
        return self.emit(_hsv, [self.cast(a, "f", 1, pos, "hsv()") for a in args], "f", 3, 24, pos, CALLS[name])

    def call(self, name, argx, pos):
        self.work += len(self.functions[name])            # (choosing between overloads)
        found = [f for f in self.functions[name] if len(f["params"]) == len(argx)]
        if not found:
            raise CodeError(f"{name}() takes {' or '.join(str(len(f['params'])) for f in self.functions[name])} values, "
                            f"not {len(argx)}", pos)
        places, args = {}, []
        for k, a in enumerate(argx):
            root = a
            while root[0] in ("dot", "index"):
                root = root[2]
            if root[0] == "var" and self.find(root[2]) and any(f["params"][k][0] != "in" for f in found):
                places[k] = self.place(a, a[1], False)    # read now, written when the function is done
                args.append(self.fetch(places[k]))
            else:
                args.append(self.value(a))

        def fit(f):                                       # overloads: the closest parameter types win
            score = 0
            for a, (way, (base, n), *_) in zip(args, f["params"]):
                score += 0 if a.n == n else 10 if a.n == 1 else 1000
                score += 0 if a.base == base else 1
            return score
        f = min(found, key=fit)
        if any(c[3] is f for c in self.calls) or name == "main":
            raise CodeError(f"{name}() calls itself: recursion isn't supported", pos)
        given = []
        for k, (a, ax, (way, (base, n), pname, _, _)) in enumerate(zip(args, argx, f["params"])):
            if way != "in" and k not in places:
                if ax[0] in ("var", "dot", "index"):
                    self.place(ax, ax[1])                 # says why it can't be written to
                raise CodeError(f"{name}() writes to '{pname}', so it needs a variable there", ax[1])
            if way != "in" and len(set(places[k][2] or ())) < len(places[k][2] or ()):
                raise CodeError(f"{name}() writes to '{pname}', and this is the same component twice", ax[1])
            given.append(self.cast(a, base, n, ax[1], f"'{pname}' of {name}()"))
        result, outs = self.enter(f, given, pos)
        for k, v in zip([k for k, p in enumerate(f["params"]) if p[0] != "in"], outs):
            self.put(places[k], v, argx[k][1])
        return result

    def enter(self, f, given, pos):
        """Run a function's body. -> (returned value or None, [values of its out parameters])"""
        saved = self.scopes, self.live, self.loops, self.free
        scope = {p[2]: Var(*p[1], v, False, self.live) for p, v in zip(f["params"], given)}
        self.scopes, self.loops, self.free = [self.scopes[0], scope], [], frozenset()
        self.calls.append([f["name"], f["type"], None, f])
        self.run(f["body"])
        value = self.calls.pop()[2]
        if f["type"] and not _no(self.live):
            raise CodeError(f"{f['name']}() must end with a return on every path", f["pos"])
        self.scopes, self.live, self.loops, self.free = saved
        return value, [scope[p[2]].value for p in f["params"] if p[0] != "in"]

    # -- statements
    def run(self, s):
        self.tick(s[1])
        if not _no(self.live):                            # nobody gets here after a return or break
            getattr(self, "s_" + s[0])(s)

    def s_block(self, s):
        self.scopes.append({})
        for x in s[2]:
            self.run(x)
        self.scopes.pop()

    def s_decl(self, s):
        _, _, (base, n), names, const = s
        for name, e, pos in names:
            if name in self.scopes[-1]:
                raise CodeError(f"'{name}' already exists here", pos)
            v = self.cast(self.value(e), base, n, e[1], f"'{name}'") if e else self.size(self.const(0, base), n)
            if len(self.scopes) == 1 and v.const is None:
                raise CodeError(f"the constant '{name}' needs a value known when compiling", pos)
            self.scopes[-1][name] = Var(base, n, v, const, self.live)

    def s_expr(self, s):
        for e in s[2]:
            self.eval(e)

    def s_if(self, s):
        _, pos, c, a, b = s
        c = self.truth(c, "if")
        if c.const is not None:
            if c.const or b:
                self.run(("block", pos, [a if c.const else b]))
            return
        before = self.live
        go = self.live = self.both(before, c)
        self.run(("block", pos, [a]))
        end_a = self.live
        other = self.live = self.both(before, self.emit(np.logical_not, [c], "b", 1, 0.5, pos))
        if b:
            self.run(("block", pos, [b]))
        self.live = before if end_a is go and self.live is other else self.either(end_a, self.live)

    def s_loop(self, s):
        _, pos, init, cond, step, body, post = s
        self.scopes.append({})
        if init:
            self.run(init)
        own = frozenset(self.scopes[-1].values())           # the loop's own counters
        gone, rounds = FALSE, 0
        while not _no(self.live):
            if cond and (rounds or not post):
                c = self.truth(cond, "the loop")
                if c.const is None:
                    raise CodeError("how many rounds a loop runs must be known when compiling: count with "
                                    "for (int i = 0; i < 8; i++) and leave early with if (...) break;", cond[1])
                if not c.const:
                    break
            rounds += 1
            if rounds > MAX_ROUNDS:
                raise CodeError(f"this loop runs more than {MAX_ROUNDS} rounds", pos)
            self.loops.append({"break": FALSE, "continue": FALSE})
            self.run(("block", pos, [body]))
            left = self.loops.pop()
            self.live = self.either(self.live, left["continue"])
            gone = self.either(gone, left["break"])
            if _no(self.live):
                break
            # the counter counts on for LEDs that have left too (nothing outside the loop can see it)
            saved, self.free = self.free, self.free | own if self.free else own
            for e in step:
                self.eval(e)
            self.free = saved
        self.live = self.either(self.live, gone)
        self.scopes.pop()

    def leave(self, s):
        if not self.loops:
            raise CodeError(f"{s[0]} only works inside a loop", s[1])
        self.loops[-1][s[0]] = self.either(self.loops[-1][s[0]], self.live)
        self.live = FALSE

    s_break = s_continue = leave

    def s_return(self, s):
        _, pos, e = s
        call = self.calls[-1]
        if call[1] is None:
            if e:
                raise CodeError(f"{call[0]}() is void: it can't return a value", pos)
        elif not e:
            raise CodeError(f"{call[0]}() must return a {tname(*call[1])}", pos)
        else:
            v = self.cast(self.value(e), *call[1], pos, "return")
            call[2] = v if call[2] is None else self.pick(self.live, v, call[2], pos)
        self.live = FALSE


# ------------------------------------------------------------------ the result ----
try:                                                      # (PyDLL: without letting go of the GIL)
    _controlfp = ctypes.PyDLL("ucrtbase")._controlfp_s
    _controlfp.argtypes = [ctypes.POINTER(ctypes.c_uint), ctypes.c_uint, ctypes.c_uint]
except (OSError, AttributeError):                         # not Windows
    _controlfp = None


def _flush(on):
    """This thread's numbers under 1e-308 count as 0, like on a GPU: the processor is up to 30 times slower at them."""
    if _controlfp:
        _controlfp(ctypes.c_uint(), 0x01000000 if on else 0, 0x03000000)


def _literal(e, n, pos):
    """A main parameter's default as plain numbers: 1, -0.5, float3(1, 0, 0)."""
    def one(x):
        sign = 1.0
        while x[0] == "un" and x[2] in "+-":
            sign, x = -sign if x[2] == "-" else sign, x[3]
        if x[0] != "num" or x[3] == "b":
            raise CodeError("a default must be plain numbers, like 1.5 or float3(1, 0, 0)", x[1])
        if abs(x[2]) > 1e9:
            raise CodeError("a default can be at most 1000000000", x[1])
        return sign * float(x[2])
    vals = [one(a) for a in e[3]] if e[0] == "new" and e[2] == ("f", n) and n > 1 else [one(e)]
    if len(vals) == 1:
        vals = vals * n
    if len(vals) != n:
        raise CodeError(f"this default needs {n} numbers", pos)
    return vals if n > 1 else vals[0]


class Code:
    """Compiled code: .inputs [{name, type, default, auto}], .outputs [{name, type}], run()."""

    def __init__(self, source):
        if not isinstance(source, str):
            raise CodeError("the code must be text")
        if len(source) > MAX_SOURCE:
            raise CodeError(f"the code is too long: {len(source)} characters (at most {MAX_SOURCE})")
        parsed = Parser(source).program()
        mains = [f for f in parsed.functions if f["name"] == "main"]
        if not mains:
            raise CodeError("there is no main function: start with float3 main(float3 pos) { ... }")
        if len(mains) > 1:
            raise CodeError("there can only be one main", mains[1]["pos"])
        main = mains[0]
        with np.errstate(all="ignore"):
            self._build(parsed, main)

    def _build(self, parsed, main):
        b = Builder()
        try:
            b.load(parsed)
            self._main(b, main)
        except CodeError as e:
            e.work = b.work
            raise
        self.work = b.work

    def _main(self, b, main):
        self.inputs, self.outputs, given, pins = [], [], [], []
        if main["type"]:
            if main["type"][0] != "f" or main["type"][1] > 3:
                raise CodeError("main must return float, float2, float3 or void" +
                                (" (a light has no alpha)" if main["type"] == ("f", 4) else ""), main["pos"])
            self.outputs.append({"name": "result", "type": "color" if main["type"][1] == 3 else PIN[main["type"][1]]})
        for way, (base, n), name, default, pos in main["params"]:
            if base != "f" or n > 3:
                raise CodeError(f"main's parameters become pins: '{name}' must be float, float2 or float3", pos)
            if len(name) > 32 or name in ("source", "result") or name[0] == "_":
                raise CodeError(f"'{name[:40]}' can't be a pin's name: choose another", pos)
            if way == "inout":
                raise CodeError("main's parameters are in or out, not inout", pos)
            if way == "out":
                self.outputs.append({"name": name, "type": "color" if n == 3 else PIN[n]})
                given.append(b.size(b.const(0, "f"), n))
                continue
            auto = default is None and name in BUILTINS and BUILTINS[name][0] == n
            self.inputs.append({"name": name, "type": PIN[n], "auto": auto,
                                "default": _literal(default, n, pos) if default else [0.0] * n if n > 1 else 0.0})
            pins.append(V("f", n))
            given.append(pins[-1])
        if len(self.inputs) > MAX_INPUTS or len(self.outputs) > MAX_OUTPUTS:
            raise CodeError(f"main can have at most {MAX_INPUTS} inputs and {MAX_OUTPUTS} outputs", main["pos"])
        if not self.outputs:
            raise CodeError("main gives nothing back: return a float3, or add an out parameter", main["pos"])
        value, outs = b.enter(main, given, main["pos"])
        self._finish(b, pins, ([value] if main["type"] else []) + outs)

    def _finish(self, b, pins, outs):
        """Drop the steps nobody needs and give each value a slot (slots are reused, so memory stays small)."""
        for v in outs:
            v.used = True
        steps = []
        for v in reversed(b.steps):
            if v.used:
                steps.append(v)
                for a in v.args:
                    a.used = True
        steps.reverse()
        self.template = [None]

        def slot(value=None):
            self.template.append(value)
            return len(self.template) - 1

        slots = {b.ctx: 0}
        for v in pins:
            slots[v] = slot()
        self.pins = [slots[v] for v in pins]
        last = {a: k for k, v in enumerate(steps) for a in v.args}
        keep = set(outs) | set(pins) | {b.ctx}
        free, self.steps = [], []
        for k, v in enumerate(steps):
            for a in v.args:
                if a not in slots:                        # a constant
                    slots[a] = slot(a.const)
            args = tuple(slots[a] for a in v.args)
            free += [slots[a] for a in set(v.args) if last[a] == k and a not in keep and a.const is None]
            slots[v] = free.pop() if free else slot()
            self.steps.append((v.fn, args, slots[v]))
        for v in outs:
            if v not in slots:
                slots[v] = slot(v.const)
        self.outs = [slots[v] for v in outs]
        # the cost in graph.py's units: what every step costs, and what the LEDs cost on top
        self.cost_steps = 0.3 + STEP_COST * sum(v.calls for v in steps)
        self.cost_leds = LED_COST * sum(v.cost for v in steps)
        if self.cost_steps > MAX_COST:
            raise CodeError(f"the code is too heavy for the lights: {len(steps)} steps a frame once its loops are unrolled. "
                            "Use fewer rounds and fewer noise() calls")
        read = {name for name, v in b.builtin.items() if v.used}
        self.dynamic = any(BUILTINS[n][2] for n in read)  # changes every frame by itself
        self.per_led = any(n in PER_LED for n in read)    # differs between LEDs by itself

    def run(self, args, ctx):
        r = self.template.copy()
        r[0] = ctx
        for k, a in zip(self.pins, args):
            r[k] = a
        _flush(True)
        try:
            for fn, a, out in self.steps:
                r[out] = fn(*[r[i] for i in a])
        finally:
            _flush(False)
        # NaN and infinity stop here: a Smooth or Trail after this node would keep them for ever
        # (and 1e300 would become infinity there)
        return tuple(np.clip(np.nan_to_num(np.asarray(r[k], float), nan=0.0), -1e9, 1e9) for k in self.outs)


# graph.py's cost units (0.15 ms a frame over the ceiling's 5 tubes, 2305 LEDs): what calling numpy costs for any step,
# and what the LEDs cost on top for a plain step like +. Measured on this PC; tests/test_hlsl.py checks them.
STEP_COST, LED_COST = 0.06, 0.025


# One source compiles at a time, and while it does Python switches threads ten times as often: compiling is pure Python,
# and the lights' thread would otherwise wait up to 5 ms for every numpy step it takes.
KEEP = 64
_LOCK, _KEEPING, _DONE = threading.Lock(), threading.Lock(), {}   # _DONE: source -> Code, or (message, line, col, work)
URGENT = threading.local()                                # .on: this thread draws the lights, so it doesn't queue


def _compile(source):
    try:
        return Code(source)
    except CodeError as e:                                # (not the exception: its traceback holds the whole program)
        return e.message, e.line, e.col, e.work
    except RecursionError:
        return "the code is nested too deeply", 1, 1, MAX_WORK
    except MemoryError:
        return "the code is too big", 1, 1, MAX_WORK


def _remember(source, res):
    with _KEEPING:
        while len(_DONE) >= KEEP:                         # the oldest goes
            del _DONE[next(iter(_DONE))]
        _DONE[source] = res
    return res


def _queue(source):
    with _LOCK:
        res = _DONE.get(source)
        if res is None:
            before = sys.getswitchinterval()
            sys.setswitchinterval(min(before, 0.0005))
            try:
                res = _remember(source, _compile(source))
            finally:
                sys.setswitchinterval(before)
    return res


def compile_code(source):
    """Code, or raises CodeError. Cached, errors too."""
    if not isinstance(source, str) or len(source) > MAX_SOURCE:
        raise CodeError("the code must be text" if not isinstance(source, str) else
                        f"the code is too long: {len(source)} characters (at most {MAX_SOURCE})")
    res = _DONE.get(source)
    if res is None:
        res = _remember(source, _compile(source)) if getattr(URGENT, "on", False) else _queue(source)
    if isinstance(res, tuple):
        e = CodeError(res[0], res[1:3])
        e.work = res[3]
        raise e
    return res
