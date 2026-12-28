"""The Code node: HLSL compiled to numpy (hlsl.py).  python -s tests\\test_hlsl.py

Own runner, no pytest. test_signature_parity needs node.js (skipped without it)."""

import json
import math
import os
import random
import shutil
import subprocess
import sys
import time
import traceback
import tracemalloc

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import graph  # noqa: E402
import hlsl  # noqa: E402
import ledshader  # noqa: E402

M = 50
X = np.linspace(-2.0, 2.0, M)
POS = np.stack([X, np.linspace(0, 5, M), np.linspace(1, -1, M)], 1)


class C:                                                 # the part of graph.Ctx that code reads
    n, m, tube, tubes, time, beats = 480, M, 1, 5, 3.25, 7.5
    coords, index, u = POS, np.arange(M, dtype=float), np.arange(M) / 479
    lut_smooth = np.linspace(0, 1, 256)[:, None] * np.ones(3)


def run(src, *args):
    with np.errstate(all="ignore"):
        out = hlsl.compile_code(src).run([np.asarray(a, float) for a in args], C)
    return out[0] if len(out) == 1 else out


def ex(expr, kind="float"):
    """An expression of x (per LED) and p (a per-LED float3)."""
    return np.broadcast_to(run(f"{kind} main(float x, float3 p) {{ return {expr}; }}", X, POS),
                           (M,) if kind == "float" else (M, int(kind[-1])))


def body(code):
    return np.broadcast_to(run(f"float main(float x, float3 p) {{ {code} }}", X, POS), (M,))


def bad(src, part, line=None, col=None):
    try:
        hlsl.compile_code(src)
    except hlsl.CodeError as e:
        assert part in str(e), (src[:80], str(e))
        assert (line is None or e.line == line) and (col is None or e.col == col), (src[:80], str(e))
        return
    raise AssertionError(f"accepted: {src[:120]}")


def same(a, b, tol=1e-9):
    assert np.allclose(a, b, atol=tol, rtol=tol), (np.asarray(a).ravel()[:6], np.asarray(b).ravel()[:6])


# ------------------------------------------------------------------ the language ----
def test_operators():
    for e, want in {
        "x + 1": X + 1, "2 - x - 1": 1 - X, "x * x / 4": X * X / 4, "-x": -X, "+x": X, "x % 0.75": np.fmod(X, 0.75),
        "1 + 2 * 3": 7, "(1 + 2) * 3": 9, "7 / 2": 3, "-7 / 2": -3, "7 / 2.0": 3.5, "7 % 4": 3, "-7 % 4": -3, "5 / 0": 0,
        "x > 0": X > 0, "x >= 0 && x < 1": (X >= 0) & (X < 1), "x < -1 || x > 1": (X < -1) | (X > 1), "!(x > 0)": X <= 0,
        "x == x": 1, "x != x": 0, "x <= 0 ? 10 : 20": np.where(X <= 0, 10, 20), "true + true": 2,
        "x > 1 ? 1 : x > 0 ? 2 : 3": np.where(X > 1, 1, np.where(X > 0, 2, 3)), "(int) x": np.trunc(X), "int(x * 3)": np.trunc(X * 3),
        "(int) x / 2": np.trunc(np.trunc(X) / 2), "(int)(x * 9) % 4": np.fmod(np.trunc(X * 9), 4), "(bool) x": X != 0,
        "1.5e1 + .5 + 2. + 1.0f + 1h": 19.5, "(2147483647 + 1) / 4": -536870912, "sign(x) / 2": 0, "sign(-x)": -np.sign(X), "65537 * 65537": 131073, "PI": math.pi, "TAU": 2 * math.pi,
    }.items():
        same(ex(e), np.asarray(want, float))


def test_vectors():
    for e, kind, want in [
        ("p.zyx", "float3", POS[:, ::-1]), ("p.rg", "float2", POS[:, :2]), ("x.xxx", "float3", np.stack([X] * 3, 1)),
        ("p[1]", "float", POS[:, 1]), ("p.xyz.yz.x", "float", POS[:, 1]), ("float3(p.xy, 1)", "float3", np.c_[POS[:, :2], np.ones(M)]),
        ("float3(1, x, p.z)", "float3", np.c_[np.ones(M), X, POS[:, 2]]), ("(float3) x", "float3", np.stack([X] * 3, 1)),
        ("p * 2 + 1", "float3", POS * 2 + 1), ("x * p", "float3", X[:, None] * POS), ("p * float3(1, 2, 3)", "float3", POS * [1, 2, 3]),
        ("(float2) p", "float2", POS[:, :2]), ("p > 0 ? p : 0", "float3", np.maximum(POS, 0)), ("x > 0 ? p : 1", "float3", np.where(X[:, None] > 0, POS, 1)),
        ("float4(p, x).wx", "float2", np.c_[X, X]), ("any(p > 1)", "float", (POS > 1).any(1)), ("all(p > -1)", "float", (POS > -1).all(1)),
        ("5", "float3", np.full((M, 3), 5.0)),
    ]:
        same(ex(e, kind), np.asarray(want, float))
    same(body("float3 a = p; a.xz = a.zx; a.y += 1; a[0] *= 2; return a.x * 100 + a.y * 10 + a.z;"),
         POS[:, 2] * 200 + (POS[:, 1] + 1) * 10 + POS[:, 0])
    same(body("float3 a = 0; a.zyx = float3(1, 2, 3); a.xy.y = 9; return dot(a, float3(100, 10, 1));"), 391)
    same(body("float3 a = 0; if (x > 0) a.y = 5; return a.y;"), np.where(X > 0, 5, 0))


def test_intrinsics():
    cl = np.clip
    one = {"sin": np.sin, "cos": np.cos, "tan": np.tan, "atan": np.arctan, "sinh": np.sinh, "cosh": np.cosh, "tanh": np.tanh,
           "floor": np.floor, "ceil": np.ceil, "round": np.round, "trunc": np.trunc, "frac": lambda v: v - np.floor(v),
           "exp": np.exp, "exp2": np.exp2, "abs": np.abs, "sign": np.sign, "saturate": lambda v: cl(v, 0, 1),
           "radians": np.radians, "degrees": np.degrees}
    pos1 = {"sqrt": np.sqrt, "log": np.log, "log2": np.log2, "log10": np.log10, "rsqrt": lambda v: v ** -0.5, "rcp": lambda v: 1 / v}
    for k, f in one.items():
        same(ex(f"{k}(x)"), f(X))
        same(ex(f"{k}(p)", "float3"), f(POS))
    for k, f in pos1.items():
        same(ex(f"{k}(x + 3)"), f(X + 3))
    unit = X / 2
    t = cl((X + 1) / 2, 0, 1)
    ln = np.linalg.norm(POS, axis=1)
    for e, want in {
        "asin(x / 2)": np.arcsin(unit), "acos(x / 2)": np.arccos(unit), "atan2(x, p.y)": np.arctan2(X, POS[:, 1]), "fmod(x, 0.3)": np.fmod(X, 0.3),
        "pow(x + 3, 2.5)": (X + 3) ** 2.5, "min(x, 0.5)": np.minimum(X, .5), "max(x, p.z)": np.maximum(X, POS[:, 2]),
        "clamp(x, -1, 0.5)": cl(X, -1, .5), "lerp(1, 3, x)": 1 + 2 * X, "mad(x, 2, 1)": X * 2 + 1, "step(0.5, x)": X >= .5,
        "smoothstep(-1, 1, x)": t * t * (3 - 2 * t), "length(p)": ln, "distance(p, 1)": np.linalg.norm(POS - 1, axis=1), "dot(p, p.zyx)": (POS * POS[:, ::-1]).sum(1),
        "length(x)": np.abs(X), "max(1, 2) / 4": 0, "normalize(p).y": POS[:, 1] / ln, "length(normalize(p * 0))": 0,
        "cross(p, float3(0, 0, 1)).x": POS[:, 1], "reflect(p, float3(0, 1, 0)).y": -POS[:, 1],
        "noise(x * 3)": graph._fbm(X[:, None] * 3, 1, 1, .5, "gradient"), "noise(p.xy)": graph._fbm(POS[:, :2], 2, 1, .5, "gradient"),
        "noise(p)": graph._fbm(POS, 3, 1, .5, "gradient"),
    }.items():
        same(ex(e), np.asarray(want, float))
    covered = set(one) | set(pos1) | {"asin", "acos", "atan2", "fmod", "pow", "min", "max", "clamp", "lerp", "mad", "step", "smoothstep", "length",
                                      "distance", "dot", "normalize", "cross", "reflect", "noise", "any", "all", "palette", "hsv"}
    assert covered == hlsl.FUNCTIONS, covered ^ hlsl.FUNCTIONS
    same(ex("hsv(0, 1, 1)", "float3"), np.tile([1.0, 0, 0], (M, 1)))
    same(ex("hsv(x, 0.5, 1)", "float3")[7], graph._hsv2rgb(X[7:8], np.array([.5]), np.array([1.0]))[0])
    same(ex("palette(0)", "float3"), 0)
    assert np.isfinite(ex("palette(x / 0)", "float3")).all() and np.isfinite(ex("noise(p / 0)")).all()
    assert np.isfinite(ex("hsv(x / 0, sqrt(x), 1)", "float3")).all()


def test_builtins():
    v = run("float main() { return time * 1000 + beats * 100 + tube * 10 + tubes; }")
    same(v, 3250 + 750 + 10 + 5)
    same(run("float3 main() { return pos; }"), POS)
    same(run("float3 main() { return float3(uv, index / (leds - 1)); }"), np.c_[C.u, np.full(M, .25), C.u])
    same(run("float main() { float time = 2; return time; }"), 2)


def test_control_flow():
    same(body("if (x > 1) return 1; if (x > 0) { return 2; } else if (x > -1) return 3; return 4;"),
         np.select([X > 1, X > 0, X > -1], [1, 2, 3], 4))
    same(body("float s = 0; for (int i = 0; i < 5; i++) s += i; return s;"), 10)
    same(body("float s = 0; for (int i = 0; i < 9; i++) { if (i > x + 3) break; s += 1; } return s;"), np.minimum(np.floor(X + 3) + 1, 9))
    same(body("float s = 0; for (int i = 0; i < 4; i++) { if (i == 1 || x > 0 && i == 2) continue; s += pow(10, i); } return s;"),
         np.where(X > 0, 1001, 1101))
    same(body("for (int i = 0; i < 6; ++i) { if (x < i - 2) return i; } return -1;"), [next((i for i in range(6) if v < i - 2), -1) for v in X])
    same(body("int i = 0; float s = 1; while (i < 3) { s *= 2; i++; } do { s += 1; i--; } while (i > 0); return s;"), 11)
    same(body("float s = 0; for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) { if (j > i) break; if (x > 0 && i == 2) break; s++; } return s;"),
         np.where(X > 0, 3, 6))
    same(body("float a = 1; if (x > 0) { float b = 2; b = b * 3; a = b; { a++; } } else a = -a; return a;"), np.where(X > 0, 7, -1))
    same(body("int i = 5; int a = i++ + ++i; i -= 2; return a * 10 + i;"), 125)
    same(body("if (x > 0) { if (x > 1) return 5; } else return 6; float q = 7; q = 8; return q;"), np.select([X > 1, X > 0], [5, 8], 6))


def ref(v):
    """What the mixed program below does, for one LED, in Python."""
    s = 0.0
    for i in range(6):
        if (i + int(v * 3)) % 2 == 0 and i != 4:
            s += 0.5
            continue
        for j in range(3):
            if v * j > 1.2:
                break
            s += 1
            if s > 9 + v:
                return s * 2
        if s > 6 - v:
            break
        s += v
    return s


def test_mixed_flow_against_python():
    src = """float go(float v) { float s = 0;
      for (int i = 0; i < 6; i++) {
        if (abs(i + (int)(v * 3)) % 2 == 0 && i != 4) { s += 0.5; continue; }
        for (int j = 0; j < 3; j++) { if (v * j > 1.2) break; s += 1; if (s > 9 + v) return s * 2; }
        if (s > 6 - v) break;
        s += v;
      }
      return s; }
    float main(float x) { float keep = 3; float r = go(x); keep++; return r + keep - 4; }"""
    same(run(src, X), [ref(v) for v in X])


def test_functions():
    src = """static const float K = 2.0 * PI, HALF = K / 4; static const float3 C = float3(1, 2, 3);
    float f(float a) { return a * 2; }  float f(float3 a) { return a.y; }
    void split(float v, out float lo, inout float n) { lo = floor(v); n += 1; if (v > 0) return; n += 1; }
    float main(float x, float3 p) { float lo, n = 5; split(x, lo, n); float3 q = 0; split(x, q.z, n);
      return f(x) + f(p) * 10 + lo * 100 + n * 1000 + q.z * C.y + HALF; }"""
    n = np.where(X > 0, 7, 9)
    same(run(src, X, POS), X * 2 + POS[:, 1] * 10 + np.floor(X) * 102 + n * 1000 + math.pi / 2)
    r, m = run("float3 main(float x, out float mask, out float2 two) : SV_Target { mask = x; two = x; two.y = 1; return 0; }", X)[:2]
    assert r.shape == (3,)
    same(m, X)
    v = run("void main(float x, out float3 c) { c = x; }", X)
    same(v, np.stack([X] * 3, 1))


def test_nan_stays_inside():
    for e in ("sqrt(-1)", "log(0)", "x / 0", "0 / (x - x)", "pow(-2, 0.5)", "1e308 * 1e308", "(int)(x / 0.0)", "asin(x * 9)"):
        v = ex(e)
        assert np.isfinite(v).all() and np.abs(v).max() <= 2147483648, (e, v)
    same(ex("saturate(sqrt(-1))"), 0)


# ------------------------------------------------------------------ errors ----
def test_errors():
    b = "float main(float x, float3 p) {\n"
    for code, part, line, col in [
        ("return tex2D(x);", "unknown function 'tex2D': textures", 2, 8), ("return 1", "';' is missing", 2, 9), ("return y;", "unknown name 'y'", 2, 8),
        ("return mix(1,2,x);", "lerp", 2, 8), ("return fract(x);", "frac", 2, 8), ("return p;", ".x", 2, 1), ("float2 a = p;", "'a' needs a float2 but gets a float3", 2, 12),
        ("return (p.xy + p).x;", "can't mix a float2 and a float3", 2, 14), ("\n  return sin();", "sin() takes 1 value, not 0", 3, 10), ("return p.w;", "'.w'", 2, 10),
        ("return p[3];", "no component", 2, 9), ("return p[(int)x];", "known when compiling", 2, 9), ("q = 1; return 1;", "doesn't exist", 2, 1), ("time = 1; return 1;", "built-in value", 2, 1),
        ("1 = 2; return 1;", "only a variable", 2, 3), ("if (x > 0) return 1;", "every path", 1, 7), ("if (p > 0) return 1; return 2;", "any()", 2, 7), ("break;", "inside a loop", 2, 1),
        ("for (int i = 0; i < x; i++) {} return 1;", "known when compiling", 2, 19), ("for (;;) {} return 1;", "more than 64 rounds", 2, 1), ("float a[3];", "arrays", 2, 8),
        ("return 1 & 2;", "bit operators", 2, 10), ("uint a = 1;", "use int", 2, 1), ("float3x3 m;", "matrices", 2, 1), ("struct A {};", "structs", 2, 1), ("return 1.5q;", "not a number", 2, 8),
        ("return main(x, p);", "recursion", 2, 8), ("return float3(1, 2);", "3 components, not 2", 2, 8), ("const float a = 1; a = 2; return a;", "is a constant", 2, 22), ("float a; float a; return 1;", "already exists", 2, 16),
        ("return x @ 2;", "unexpected character", 2, 10), ("return 99999999999;", "too big for an int", 2, 8), ("else return 1;", "no if", 2, 1), ("return;", "must return a float", 2, 1), ("float if = 1;", "can't be a name", 2, 7),
    ]:
        bad(b + code + "\n}", part, line, col)
    for src, part in [
        ("", "there is no main"), ("float f() { return 1; }", "there is no main"), ("int main() { return 1; }", "must return float"), ("float4 main() { return 1; }", "no alpha"),
        ("void main() {}", "gives nothing back"), ("float main(int x) { return 1; }", "'x' must be float"), ("float main(float source) { return 1; }", "can't be a pin"), ("float main(inout float a) { return 1; }", "inout"),
        ("float main(float a, float a) { return 1; }", "two parameters"), ("float main(float a = x) { return 1; }", "plain numbers"), ("float x; float main() { return 1; }", "static const"), ("static const float T = time; float main() { return T; }", "known when compiling"),
        ("float a() { return b(); } float b() { return a(); } float main() { return a(); }", "recursion"), ("float sin(float x) { return 1; } float main() { return 1; }", "built-in function"), ("float main() { return 1;", "never closed"),
        ("#define A 1\nfloat main() { return A; }", "preprocessor"), ("/* float main() {}", "never ends"), ("float f(float a = 1) { return a; } float main() { return f(1); }", "default"), ("void f() {} float main() { return f(); }", "no value"),
        ("float main(" + ", ".join(f"float a{i}" for i in range(13)) + ") { return 1; }", "at most 12"), ("float main() { return 1; }" + " " * 8000, "too long"), ("float main() { return 1; } float main(float x) { return 1; }", "one main"),
    ]:
        bad(src, part)
    for v in (None, 5, ["x"], {}):
        bad(v, "must be text")


def test_hostile():
    """Readable errors or a program, never another exception; under 1 s and 200 MB."""
    big = [
        "float main(){return " + "(" * 3900 + "1" + ")" * 3900 + ";}", "float main(){return " + "-" * 7900 + "1;}", "float main(){return " + "1+" * 3900 + "1;}", "float main(){" + "{" * 3900 + "}" * 3900 + "return 1;}",
        "float main(){" + "if(1)" * 1500 + ";return 1;}", "float main(float x){" + "if(x>0);else " * 600 + ";return 1;}", "float main(float x){return " + "x>0?1:" * 1300 + "1;}", "float main(float x){" + "x=" * 3900 + "1;return x;}",
        "float main(float x){return " + "sin(" * 1900 + "x" + ")" * 1900 + ";}", "float main(){float3 a;return a" + ".xyz" * 1900 + ".x;}", "float main(){return " + "(int)" * 1550 + "1;}", "/*" * 4000, "\"" * 8000, "\x00" * 99, "float main(){return " + "9" * 7900 + ";}",
        "float main(){return 1e" + "9" * 7900 + ";}", "é" * 100, "float main(float x){return " + "noise(x)+" * 800 + "1;}", "float main(){return " + "noise(float3(1,2,3))+" * 370 + "1;}",
        "float main(){" + "".join(f"for(int i{k}=0;i{k}<64;i{k}++)" for k in range(9)) + ";return 1;}", "float main(){float s=0;" + "".join(f"for(int i{k}=0;i{k}<64;i{k}++)" for k in range(4)) + "s+=noise(float3(s,1,2));return s;}",
        "float main(float x){" + "".join(f"for(int i{k}=0;i{k}<64;i{k}++)" for k in range(5)) + "x=sin(x);return x;}",
        "float f0(float x){return x;}" + "".join(f"float f{k}(float x){{return f{k-1}(x)+f{k-1}(x);}}" for k in range(1, 60)) + "float main(float x){return f59(x);}",
        "void f0(){}" + "".join(f"void f{k}(){{f{k-1}();f{k-1}();}}" for k in range(1, 90)) + "float main(){f89();return 1;}", "float main(float x){" + "float4 " + ",".join(f"a{k}=x+{k}" for k in range(700)) + ";return a0.x;}",
        "float f0(float x){return x;}" + "".join(f"float f{k}(float x){{return f{k-1}(x);}}" for k in range(1, 190)) + "float main(float x){return f189(x);}",
    ]
    for src in big:
        hlsl._DONE.clear()
        tracemalloc.start()
        t0 = time.perf_counter()
        try:
            c = hlsl.compile_code(src)
            c.run([X] * len(c.inputs), C)
        except hlsl.CodeError as e:
            assert e.message and e.line >= 1 and e.col >= 1 and len(str(e)) < 300, str(e)[:400]
        peak = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        hlsl._DONE.clear()
        t1 = time.perf_counter()
        try:
            hlsl.compile_code(src)
        except hlsl.CodeError:
            pass
        took = time.perf_counter() - t1
        assert took < 1 and peak < 200e6, (src[:60], round(took, 2), peak, t1 - t0)


SAMPLE = """static const float K = 2.0;
float wave(float3 q, inout float n) { n += 1; if (q.x > 0.5) return sin(q.x * K); return frac(q.y); }
float3 main(float3 pos, float time, float x = 1.0, out float mask) {
  float3 c = float3(0.1, x, 0); float n = 0; int2 k = int2(1, 2);
  for (int i = 0; i < 4; i++) { if (pos.x > i) continue; c.xz += wave(pos * i, n) / (n + k.y); if (c.x > 2) break; }
  mask = any(c > 0.5) ? 1 : saturate(c.g); while (false) {} do { n--; } while (false);
  return lerp(c, palette(noise(pos.xy)), 0.5) * (time % 2 >= 1 && x != 0 ? 1 : 0.5); }"""


def test_fuzz():
    rnd = random.Random(7)
    toks = [t[1] for t in hlsl._tokens(SAMPLE)][:-1]
    ok = 0
    with np.errstate(all="ignore"):
        for k in range(4000):
            t = list(toks)
            for _ in range(rnd.choice((1, 1, 2, 4))):
                i = rnd.randrange(len(t))
                how = rnd.randrange(4)
                if how == 0:
                    del t[i]
                elif how == 1:
                    t.insert(i, rnd.choice(toks))
                elif how == 2:
                    t[i] = rnd.choice(toks)
                else:
                    j = rnd.randrange(len(t))
                    t[i], t[j] = t[j], t[i]
            src = " ".join(t)
            try:
                c = hlsl.compile_code(src)
            except hlsl.CodeError as e:
                assert e.message and e.line == 1 and 1 <= e.col <= len(src) + 1
                continue
            ok += 1
            args = [POS if x["type"] == "vec3" else POS[:, :2] if x["type"] == "vec2" else X for x in c.inputs]
            for o, v in zip(c.outputs, c.run(args, C)):
                n = graph.SIZE[o["type"]]
                assert np.isfinite(v).all() and v.shape in (((), (M,)) if n == 1 else ((n,), (M, n))), (src, v.shape)
    assert ok > 60, ok


# ------------------------------------------------------------------ in a graph ----
def G(source, params=None, links=(), nodes=(), out="color", pin="result"):
    return {"version": 1, "nodes": [{"id": "c", "type": "code", "params": {"source": source, **(params or {})}},
                                    {"id": "out", "type": "output"}, *nodes],
            "links": [{"from": ["c", pin], "to": ["out", out]}, *links]}


LINE = [np.stack([np.linspace(0, 5, 480), np.full(480, float(y)), np.full(480, 2.5)], 1) for y in range(5)]
PAL = graph.SoftPalette(graph._palette(None))
LOOK = {"palette": PAL, "calm": False}


def values(g, node="c", t=4.0):
    return graph.previews(g, LINE, LOOK, t=t, tube=2)[node]


def colours(g, t=4.0):
    """The Output's exact colours on a 480-LED tube."""
    prog = graph.Program(g)
    ctx = graph.Ctx(480, np.arange(480), LINE[2], [0, 0, 2.5], [5, 4, 2.5], 2, 5, prog.space, prog.origin, PAL, False)
    env, state = prog.new_env(ctx), {}
    for k, at in enumerate((t - 1, t)):
        ctx.frame(1 / 40, graph._features(at), {}, 0, at, at * 2)
        out = prog.run(ctx, env, state, k == 0)
    return out


BRIEF = """float3 main(float3 pos, float time, float speed = 1.0)
{
    float wave = sin(pos.x * 2.0 - time * speed) * 0.5 + 0.5;
    return lerp(float3(0.1, 0.0, 0.3), float3(1.0, 0.4, 0.0), smoothstep(0.2, 0.8, wave));
}"""


def test_same_as_nodes():
    def L(a, ap, b, bp):
        return {"from": [a, ap], "to": [b, bp]}
    nodes = [("p", "coordinates", {}), ("x", "mask", {"y": False}), ("t", "time", {}), ("m", "multiply", {"b": 2.0}), ("s", "subtract", {}),
             ("w", "sine", {"period": graph.TAU, "range": "0..1"}), ("st", "smoothstep", {"min": 0.2, "max": 0.8}),
             ("a", "vector", {"value": [0.1, 0, 0.3]}), ("b", "vector", {"value": [1, 0.4, 0]}), ("l", "lerp", {}), ("out", "output", {})]
    plain = {"version": 1, "nodes": [{"id": i, "type": t, "params": q} for i, t, q in nodes], "links": [
        L("p", "coords", "x", "vector"), L("x", "result", "m", "a"), L("m", "result", "s", "a"), L("t", "time", "s", "b"), L("s", "result", "w", "x"),
        L("w", "result", "st", "x"), L("a", "value", "l", "a"), L("b", "value", "l", "b"), L("st", "result", "l", "alpha"), L("l", "result", "out", "color")]}
    assert np.ptp(colours(plain)) > 0.5
    same(colours(G(BRIEF)), colours(plain))
    wired = G(BRIEF, nodes=[{"id": "p", "type": "coordinates"}, {"id": "t", "type": "time"}],
              links=[L("p", "coords", "c", "pos"), L("t", "time", "c", "time")])
    same(colours(wired), colours(plain))


def test_pins_and_values():
    s = "float main(float a = 0.25, float3 b = float3(0, 0.5, 0), float2 c = 0.125, float time) { return a + b.y + c.x; }"
    assert np.allclose(values(G(s, out="brightness"))["min"], .875)
    assert np.allclose(values(G(s, {"a": 1, "b": [0, 0, 0]}, out="brightness"))["min"], 1.125)
    assert "must be a number" in graph.validate(G(s, {"a": "x"}))[0]["message"]
    assert "must be three numbers" in graph.validate(G(s, {"b": 1}))[0]["message"]
    k = {"id": "k", "type": "vector", "params": {"value": [1, 2, 3]}}
    e = graph.validate(G(s, nodes=[k], links=[{"from": ["k", "value"], "to": ["c", "a"]}]))
    assert len(e) == 1 and "input 'a' takes a float but gets a vec3" in e[0]["message"], e
    e = graph.validate(G(s, nodes=[k], links=[{"from": ["k", "value"], "to": ["c", "zz"]}]))
    assert len(e) == 1 and "no input 'zz' (inputs: a, b, c, time)" in e[0]["message"], e
    two = "void main(out float3 col, out float mask) { col = float3(1, 0.5, 0); mask = uv.x > 0.5; }"
    g = G(two, pin="col", links=[{"from": ["c", "mask"], "to": ["out", "brightness"]}])
    same(colours(g), np.where(np.arange(480)[:, None] / 479 > .5, [1, .5, 0], 0))


def test_static_and_dynamic():
    for s, dyn in [("float3 main(float3 pos) { return pos; }", False), ("float3 main() { return time; }", True), ("float3 main(float time) { return time; }", True),
                   ("float3 main(float beats) { return beats; }", True), ("float3 main() { float a = time; return pos; }", False)]:
        p = graph.Program(G(s))
        assert p.static["c"] is (not dyn), s
    assert not np.allclose(colours(G("float3 main(float time) { return frac(time / 7); }"), 4), colours(G("float3 main(float time) { return frac(time / 7); }"), 5))


def test_broken_code_is_one_error():
    g = G("float3 main(float3 pos)\n{\n  return oops;\n}", nodes=[{"id": "k", "type": "vector"}], links=[{"from": ["k", "value"], "to": ["c", "pos"]}])
    e = graph.validate(g)
    assert len(e) == 1 and e[0]["node"] == "c" and (e[0]["line"], e[0]["col"]) == (3, 10) and "line 3, column 10: unknown name 'oops'" in e[0]["message"], e
    for v in (None, 5, "x" * 9000, ["a"]):
        e = graph.validate(G(v))
        assert len(e) == 1 and "source must be text" in e[0]["message"], e
    assert graph.validate({"nodes": [{"id": "c", "type": "code"}, {"id": "o", "type": "output"}]}) == []


def test_schema_json():
    d = next(n for n in json.loads(json.dumps(graph.schema()))["nodes"] if n["type"] == "code")
    assert [x["name"] for x in d["inputs"]] == ["pos", "time", "speed"] and d["outputs"] == [{"name": "result", "type": "color"}]
    assert [p["name"] for p in d["params"]] == ["source", "speed"] and d["params"][0]["type"] == "code"


def test_ledshader_round_trip():
    fx = {"id": "my-code", "name": "Code", "scene": "graph", "graph": G(BRIEF, {"speed": 2})}
    doc = json.loads(json.dumps(ledshader.export(fx, [], [])))
    assert doc["effect"]["graph"]["nodes"][0]["params"] == {"source": BRIEF, "speed": 2}, doc


def test_cost():
    """The estimate is within a factor of 2 of what a frame takes, or above it; nothing accepted takes 25 ms."""
    loop = "float3 main(float3 pos, float time) { float3 c = 0; for (int i = 0; i < %d; i++) { %s } return c; }"
    cases = {"brief": BRIEF, "plain": loop % (60, "c += sin(pos * i + time);"), "scalar": loop % (64, "c.x += pos.x * i + time; c.x *= 0.5;"),
             "noise": loop % (4, "c += noise(pos * i + time);"), "pow": loop % (30, "c += pow(abs(pos), time + i);"),
             "ints": loop % (40, "c += (int)(pos * 9 + time) / (i + 2);"), "swizzle": loop % (40, "c.zx = c.xy + time; c = float3(c.yz, i);"),
             "uniform": "float3 main(float time) { float s = time; for (int i = 0; i < 64; i++) { s = sin(s) + i; s *= 2; } return s; }",
             **{f"u {k}": "float3 main(float time) { float3 s = time; for (int i = 0; i < %d; i++) { %s } return s; }" % (n, e) for k, n, e in (
                 ("noise1", 60, "s.x = noise(s.x + i);"), ("noise3", 50, "s = noise(s + i);"), ("palette", 64, "s = palette(s.x + i);"), ("hsv", 64, "s = hsv(s.x, s.y, i);"),
                 ("ints", 64, "s = (int3)(s * 99) / (i + 2);"), ("cross", 64, "s = cross(s, s.yzx);"))},
             "fmod": loop % (40, "c += fmod(pos * 1e300 + time, 1e-300);"), "branches": loop % (25, "if (c.x > pos.y + time) break; if (pos.x > i) { c.y += 1; continue; } c.x += length(pos);")}
    bad_ = []
    for name, s in cases.items():
        g = G(s)
        errs, info = graph._analyse(g)
        said = graph.graph_cost(info)[0] * graph.COST_MS
        prog = graph.Program(g)
        ctx = graph.Ctx(461, np.arange(461), LINE[2][:461], [0, 0, 2.5], [5, 4, 2.5], 2, 5, prog.space, prog.origin, PAL, False)
        env, state, took = prog.new_env(ctx), {}, []
        for k in range(60):
            ctx.frame(1 / 40, {}, {}, 0, k / 40, k / 20)
            t0 = time.perf_counter()
            prog.run(ctx, env, state, k == 0)
            took.append((time.perf_counter() - t0) * 5000)
        ms = float(np.percentile(took[5:], 20))               # (this PC does other work too)
        print(f"        {name:9} {len(hlsl.compile_code(s).steps):4} steps  measured {ms:6.2f} ms  estimate {said:6.2f} ms")
        if ms > 2 * said + 0.1:
            bad_.append(name)
        assert errs or ms < 25, name
    assert not bad_, bad_
    e = graph.validate(G(loop % (64, "c += noise(pos * i + time);")))
    assert len(e) == 1 and "too heavy" in e[0]["message"] and "noise() calls" in e[0]["message"], e


def test_places():
    """What an assignment writes to is worked out once."""
    n = "return v.x * 100 + v.y * 10 + v.z + i * 1000;"
    for s in ("v[i++] += 1;", "v[i++]++;", "++v[i++];", "v[i++] = 1;", "v.xyz[i++] -= -1;"):
        same(body("float3 v = 0; int i = 0; " + s + n), 1100)
    same(run("void f(inout float a) { a += 1; } float main() { float3 v = 0; int i = 0; f(v[i++]); " + n + "}"), 1100)
    same(body("float3 v = float3(1, 2, 3); v.zx.y = 7; v.zyx.xy += 1; return v.x * 100 + v.y * 10 + v.z;"), 734)
    same(body("float3 v = 0; v.zyx = float3(1, 2, 3); v.xyz *= 2; return v.x * 100 + v.y * 10 + v.z;"), 642)
    # overloads may call each other, but not themselves
    same(run("float f(float a) { return a * 2; } float f(float3 a) { return f(a.x) + f(a.y); } float main() { return f(float3(1, 2, 3)); }"), 6)
    bad("float f(float a) { return f(a); } float main() { return f(1); }", "calls itself")
    bad("float f(float a) { return f(float2(a, a)); } float f(float2 a) { return f(a.x); } float main() { return f(1.0); }", "calls itself")
    # an out parameter next to an overload that only reads
    two = "void f(out float a) { a = 1; } float f(float3 a) { return a.y; } "
    same(run("void f(inout float3 a) { a += 1; } float f(float2 a) { return a.y; } float main() { float3 v = 5; return f(v.xx); }"), 5)
    bad("void f(inout float2 a) { a += 1; } float main() { float3 v = 5; f(v.xx); return 1; }", "twice")
    same(run(two + "float main(float x) { return f(float3(1, 2, 3).zyx); }", X), 2)
    bad("void f(out float a) { a = 1; } float main() { f(time); return 1; }", "built-in value")
    bad("void f(out float a) { a = 1; } float main() { f(1 + 2); return 1; }", "needs a variable")
    bad("float main() { float3 v; v.xx.x = 1; return 1; }", "twice")
    for pin in ("_w", "_active", "_sizes"):
        bad(f"float main(float {pin}) {{ return 1; }}", "can't be a pin's name")
    same(run("float main(float x) { return x * 1e300; }", np.array([-1.0, 1.0])), [-1e9, 1e9])
    same(ex("smoothstep(0, 0, x)"), X > 0)


def codes(n, src):
    return {"version": 1, "nodes": [{"id": f"c{k}", "type": "code", "params": {"source": src % k}} for k in range(n)] + [{"id": "out", "type": "output"}], "links": []}


def test_many_codes():
    """Code nodes together: how many, how long they compile, what they cost (also when they aren't wired in)."""
    one = "float3 main(float3 pos) { return pos * %d; }"
    assert graph.validate(codes(16, one)) == []
    e = graph.validate(codes(95, one))
    assert len(e) == 1 and "at most 16 Code nodes" in e[0]["message"], e
    slow = "float main() { int s = 0; for (int i = 0; i < 64; i++) for (int j = 0; j < 25; j++) s += i; return %d; }"
    for _ in range(2):                                    # the same answer when it's cached
        e = graph.validate(codes(16, slow))
        assert 5 < len(e) < 14 and all("too long to compile" in x["message"] for x in e), e
    assert graph.validate(codes(2, slow)) == []
    heavy = "float3 main(float3 pos, float time) { float3 c = %d; for (int i = 0; i < 5; i++) c += noise(pos * i + time); return c; }"
    assert graph.validate(codes(1, heavy)) == []
    e = graph.validate(codes(8, heavy))
    assert len(e) == 1 and "too heavy" in e[0]["message"], e
    bad("float main(float x) { for (int i = 0; i < 60; i++) for (int j = 0; j < 2; j++) x = noise(x) + j; return x; }", "too heavy")
    assert set(graph.Program(codes(3, one)).defs) == {"out"}
    # overloads count too, the thread switching is put back, and errors don't keep the program alive
    was = sys.getswitchinterval()
    many = "".join(f"int f({a} a,{b} b,{c} c){{return 1;}}" for a in ("int", "bool", "int2", "int3", "half") for b in ("int", "bool", "int2", "int3", "half") for c in ("int", "bool", "int2", "int3", "half"))
    bad(many + "float main(){for(int i=0;i<64;i++)for(int j=0;j<64;j++)f(1,1,i);return 1;}", "too long")
    assert sys.getswitchinterval() == was and len(hlsl._DONE) <= hlsl.KEEP
    assert all(isinstance(v, (hlsl.Code, tuple)) for v in hlsl._DONE.values())


def test_stall_guard():
    """Slow frames that add up stop a graph, also later on and with fast ones between; a busy PC doesn't."""
    def play(frames, n):
        sc = graph.GraphScene(480, {**LOOK, "graph": G(BRIEF), "background": 1.0, "density": 1.0, "seed": 0}, np.random.default_rng(0), pos=LINE[0])
        sc.times, spent, left = [1.0] * 40, 0.0, 0.0
        for k in range(n):
            ms, cpu = frames(k)
            left += cpu
            step = left // 15.625 * 15.625                # Windows' steps
            left -= step
            sc._guard(ms, step)
            spent += ms
            if sc.program is None:
                assert "too slow" in sc.error
                return spent
        return None
    assert play(lambda k: (30.0, 2.5), 2000) is None      # waiting for other work
    assert play(lambda k: (4.0, 4.0), 2000) is None
    assert play(lambda k: (30.0, 2.5) if k < 400 else (50.0, 50.0), 500) <= 400 * 30 + 2500   # slow after a long wait
    assert play(lambda k: (12.0, 12.0) if k % 400 == 0 else (2.0, 2.0), 4000) is None
    assert 200 <= play(lambda k: (50.0, 50.0), 99) <= 250
    assert play(lambda k: (8.5, 8.5), 99) <= 250
    assert play(lambda k: (50.0, 50.0) if k % 20 < 4 else (1.0, 1.0), 99) <= 350   # fast frames between


def test_tiny_numbers():
    """Numbers under 1e-308 are 0 while code runs (they are very slow), and only then."""
    if not hlsl._controlfp:
        return
    same(run("float main(float x) { return x * 1e-200 * 1e200 * 1e200; }", np.array([1e-110, 1.0])), [0, 1e9])
    assert np.float64(1e-200) * 1e-110 > 0
    c = hlsl.compile_code("float main(float2 x) { return x.x; }")
    try:
        c.run([None], C)
    except Exception:
        pass
    assert np.float64(1e-200) * 1e-110 > 0


def test_lights_dont_queue():
    """The thread that draws the lights compiles at once, also while a request holds the compiler."""
    g = G("float3 main(float3 pos) { return pos * 0.123; }")
    with hlsl._LOCK:
        sc = graph.GraphScene(480, {**LOOK, "graph": g, "background": 1.0, "density": 1.0, "seed": 0}, np.random.default_rng(0), pos=LINE[0])
    assert sc.program and not sc.error and not hlsl.URGENT.on


def test_signature_parity():
    """web/hlsl.js reads the same pins from a source as the compiler."""
    node = shutil.which("node")
    if not node:
        print("        (no node.js: skipped)")
        return
    good = [BRIEF, SAMPLE, graph.CODE_SOURCE, "float main(){return 1;}", "half3 main(void){return 1;}", "void main(out float3 a,out float b,out float2 c){a=1;b=2;c=3;}",
            "// main(\n/* float main(float no) */ float f(float main){return main;} float2 main(in float a=-1.5e1f, const float3 b = half3(1,-2,+.5), float2 c=(3)) : SV_Target {return a;}",
            "float main(float time=1, float3 uv, float2 pos, float2 uv2, float beats, float3 k = - - 2, float3 j = (float3((1),2,3))){return 1;}",
            "static const float K = 1; float g(){ return K; }\nfloat3\nmain\n(\nfloat3 pos // x, y\n, float toString)\n{ return pos; }",
            "float main(" + ", ".join(f"float a{i}" for i in range(12)) + "){return 1;}", "float main(float constructor, float index, float tube, float leds, float tubes, float2 uv){return 1;}"]
    broken = ["", "main(", "float main", "float main(", "float main(float", "float main(float a", "float main(flo a) {}", "float main(float a,) {}", "float main(float a float b){}",
              "float3 main(float a = ) {}", "float main(float a = " + "(" * 7000, "float main(float3 a = " + "(" * 3000 + ")" * 3000 + ")", "float main(float a = " + "-" * 7000 + "1)", "float4 main(){return 1;}", "float main(float _w){return 1;}", "void main(out float _a){_a=1;}"]
    js = ("const h=require(process.argv[1]);let s='';process.stdin.on('data',d=>s+=d).on('end',()=>"
          "process.stdout.write(JSON.stringify(JSON.parse(s).map(x=>h.signature(x)))))")
    r = subprocess.run([node, "-e", js, os.path.join(HERE, "..", "web", "hlsl.js")], input=json.dumps(good + broken), capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    got = json.loads(r.stdout)
    for src, g in zip(good, got):
        c = hlsl.compile_code(src)
        assert g == {"inputs": c.inputs, "outputs": c.outputs}, (src[:200], g, c.inputs, c.outputs)
    for src, g in zip(broken, got[len(good):]):
        assert g is None, (src[:80], g)
    words = open(os.path.join(HERE, "..", "web", "hlsl.js"), encoding="utf-8").read().split("const FUNCTIONS")[1].split("const PIN")[0]
    assert set(words.replace("'", " ").split()) >= hlsl.FUNCTIONS


if __name__ == "__main__":
    tests = [(k, v) for k, v in list(globals().items()) if k.startswith("test_") and callable(v)]
    failed = 0
    for name, fn in tests:
        t0 = time.perf_counter()
        try:
            fn()
            print(f"ok    {name}  ({(time.perf_counter() - t0) * 1000:.0f} ms)")
        except Exception:
            failed += 1
            print(f"FAIL  {name}")
            traceback.print_exc()
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
