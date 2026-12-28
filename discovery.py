"""Finds WLED controllers on the network and remembers the adopted ones by MAC.

IPs come and go (new router, DHCP), MAC addresses don't. devices.json keeps the
adopted controllers in show order with their last known IP and strip layout,
so the show keeps its shape even while a controller is offline:

    [{"mac": "aabbccddeeff", "name": "ceiling-1", "ip": "192.168.1.68", "strips": [480, 480]}, ...]
"""

import ipaddress
import json
import os

import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests

SCAN_EVERY = 300          # full network scan (finds new controllers / moved ones)
CHECK_EVERY = 30          # quick check of the adopted controllers at their last IP


def _get(url, timeout=2.0, cap=256 * 1024):
    """JSON from a device, bounded: a host that streams forever or drips bytes can't hold a scan up."""
    deadline = time.monotonic() + 2 * timeout
    with requests.get(url, timeout=timeout, stream=True) as r:
        buf = bytearray()
        for chunk in r.iter_content(8192):
            buf += chunk
            if len(buf) > cap or time.monotonic() > deadline:
                raise ValueError("answer too big or too slow")
    return json.loads(bytes(buf))


def probe(ip, timeout=2.0):
    """{"mac", "ip", "name", "version", "leds", "strips"} if a WLED answers at ip, else None. "guess": True
    when it didn't say how its LEDs are split (its settings didn't load): strips is then one strip of them all."""
    guess = False
    try:
        info = _get(f"http://{ip}/json/info", timeout)
        if not (isinstance(info, dict) and info.get("ver") and info.get("mac")):
            return None
        try:
            strips = [int(o["len"]) for o in _get(f"http://{ip}/json/cfg", timeout)["hw"]["led"]["ins"]]
        except (requests.RequestException, ValueError, KeyError, TypeError):
            strips, guess = [int(info.get("leds", {}).get("count", 0))], True
        try:
            uptime = int(info.get("uptime"))
        except (TypeError, ValueError):
            uptime = None
        return {"mac": info["mac"].lower().replace(":", ""), "ip": ip, "name": info.get("name") or ip,
                "version": info.get("ver"), "leds": sum(strips), "strips": strips, "uptime": uptime,
                **({"guess": True} if guess else {})}
    except (requests.RequestException, ValueError):
        return None


def local_subnets():
    """The /24 networks this PC is on (primary interface first)."""
    nets = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))            # no packet is sent; picks the default interface
        nets.append(ipaddress.ip_network(f"{s.getsockname()[0]}/24", strict=False))
        s.close()
    except OSError:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            net = ipaddress.ip_network(f"{ip}/24", strict=False)
            if not ip.startswith(("127.", "169.254.")) and net not in nets:
                nets.append(net)
    except OSError:
        pass
    return nets


def _port_open(ip, port=80, timeout=0.6):
    try:
        with socket.create_connection((ip, port), timeout=timeout):
            return True
    except OSError:
        return False


def scan(extra_ips=()):
    """Every WLED controller reachable on the local /24 networks: {mac: info}."""
    hosts = {str(h) for net in local_subnets() for h in net.hosts()}
    for ip in extra_ips:                            # also the subnets controllers were last seen on
        try:
            hosts |= {str(h) for h in ipaddress.ip_network(f"{ip}/24", strict=False).hosts()}
        except ValueError:
            pass
    with ThreadPoolExecutor(96) as pool:
        open_ips = [ip for ip, ok in zip(hosts, pool.map(_port_open, hosts)) if ok]
        found = [r for r in pool.map(probe, open_ips) if r]
    return {d["mac"]: d for d in found}


class Registry:
    """Adopted controllers (by MAC) + everything else seen on the network."""

    def __init__(self, path, seed=(), log=print):
        self.sync_names = True                      # the office follows the names set in WLED; projects keep their own
        self.path, self.log = path, log
        self.lock = threading.RLock()
        self.retired = False                            # replaced by another project's registry: never writes again
        self._saved = None
        self._unread = False                            # the file is there but couldn't be read: never written over
        saved = self._read()
        if saved is not None:
            self.adopted, self._saved = saved, json.dumps(saved, sort_keys=True)
        else:
            self.adopted = [dict(d) for d in seed]
            self._unread = os.path.lexists(path)
            if self._unread:
                self.log(f"! {path.name} can't be read: it is left as it is" + (", and the built-in list is used" if seed else ""))
            else:
                self._save()
        self.online = {d["mac"]: False for d in self.adopted}
        self.uptime = {}                                # mac -> last uptime (s): a drop = it restarted
        self.seen = {}                              # mac -> latest probe/scan info, adopted or not
        self.scanning = False
        self.last_scan = 0.0
        self.on_change = lambda layout_changed: None

    def _read(self):
        """The saved list, or None. A read can fail for a moment (the file is being written, or another program
        has it open), so it is tried again."""
        for wait in (0.02, 0.1, 0.2, 0):
            try:
                v = json.loads(self.path.read_text(encoding="utf-8-sig"))
                if isinstance(v, list):
                    return v
            except FileNotFoundError:
                return None
            except (OSError, ValueError):
                pass
            time.sleep(wait)
        return None

    def _again(self):
        """The file couldn't be read: can it now? Then its list is used. (under self.lock)"""
        saved = self._read()
        if saved is None:
            self._unread = os.path.lexists(self.path)   # (deleted: there is nothing left to write over)
            return False
        self.adopted, self._saved, self._unread = saved, json.dumps(saved, sort_keys=True), False
        for d in saved:
            self.online.setdefault(d["mac"], False)
        return True

    def _for_a_change(self):
        """Before someone adds or removes a controller: that never replaces a list that couldn't be read."""
        with self.lock:
            again = self._unread and self._again()
            if self._unread:
                raise ValueError(f"The list of controllers ({self.path.name}) can't be read, so nothing was changed. Try again "
                                 "in a moment; if it was changed by hand, fix it first.")
        if again:
            self.on_change(True)                        # (outside the lock, as everywhere)

    def _save(self):
        if self.retired or self._unread:
            return
        snap = json.dumps(self.adopted, sort_keys=True)
        if snap == self._saved:                         # nothing changed (a scan that found the same): no rewrite
            return
        self.path.write_text(json.dumps(self.adopted, indent=2), encoding="utf-8")
        self._saved = snap

    # -- views -----------------------------------------------------------------
    @staticmethod
    def _network(d):
        """Art-Net, sACN, USB DMX or a DMX fixture (projects.is_network): never WLED's DDP, never probed."""
        import projects                           # (on first use: discovery is imported before projects in places)
        return projects.is_network(d)

    def devices(self):
        with self.lock:
            return [{"mac": d["mac"], "ip": d.get("ip"), "name": d.get("name") or d["mac"],
                     "online": self.online.get(d["mac"], False), "strips": len(d["strips"]),
                     "leds": sum(d["strips"]), "adopted": True, **({"dmx": True} if d.get("fixture") is not None else {}), **({"virtual": True} if d.get("virtual") else {}),
                     **({"protocol": d["protocol"]} if d.get("protocol") and not d.get("virtual") else {})}
                    for d in self.adopted]

    def discovered(self):
        with self.lock:
            mine = {d["mac"] for d in self.adopted}
            return [{"mac": mac, "ip": v["ip"], "name": v["name"], "strips": len(v["strips"]),
                     "leds": v["leds"], "version": v["version"]}
                    for mac, v in self.seen.items() if mac not in mine]

    def layout(self):
        """[(mac, ip, online, [strip sizes])] in show order."""
        with self.lock:
            return [(d["mac"], d.get("ip"), self.online.get(d["mac"], False) and not self._network(d), list(d["strips"]))
                    for d in self.adopted]          # (Art-Net and sACN controllers never get WLED's DDP: outputs.py)

    def find(self, mac):
        with self.lock:
            return next((d for d in self.adopted if d["mac"] == mac), None) or self.seen.get(mac)

    # -- updates -----------------------------------------------------------------
    def _apply(self, info):
        """Fold one probe result in. Returns (changed, layout_changed)."""
        mac = info["mac"]
        d = next((d for d in self.adopted if d["mac"] == mac), None)
        if d and info.get("guess"):                  # half an answer (a busy controller) never changes known strips:
            info = {**info, "strips": list(d["strips"]), "leds": sum(d["strips"])}    # the LED map depends on them
        self.seen[mac] = info
        if d is None:
            return False, False
        changed = layout = False
        if d.get("ip") != info["ip"]:
            self.log(f"{info['name']} moved: {d.get('ip')} -> {info['ip']}")
            d["ip"], changed = info["ip"], True
        if self.sync_names and d.get("name") != info["name"]:
            d["name"], changed = info["name"], True
        if d["strips"] != info["strips"]:
            self.log(f"{info['name']} now has strips {info['strips']} (was {d['strips']})")
            d["strips"], changed, layout = info["strips"], True, True
        up, was = info.get("uptime"), self.uptime.get(mac)
        if up is not None:
            # uptime going backwards = the controller restarted (a power dip/brownout or a crash): log it,
            # since WLED shows its own look while it boots and nothing else would record it
            if was is not None and up < was and self.online.get(mac):
                self.log(f"! {info['name']} restarted by itself (up {up} s, had been up {was} s): power dip or crash")
            self.uptime[mac] = up
        if not self.online.get(mac):
            self.log(f"{info['name']} is online at {info['ip']}")
            self.online[mac], changed = True, True
        return changed, layout

    def check(self, full=False):
        """Quick-check adopted controllers; full scan if one is missing or it's time."""
        changed = layout = False
        with self.lock:
            if self._unread and self._again():
                changed = layout = True
            targets = [(d["mac"], d.get("ip")) for d in self.adopted if d.get("ip") and not self._network(d)]
        missing = []
        for mac, ip in targets:
            info = probe(ip)
            with self.lock:
                if info and info["mac"] == mac:
                    c, l = self._apply(info)
                    changed, layout = changed or c, layout or l
                else:
                    missing.append(mac)
                    if info:                        # a different WLED took this IP
                        self._apply(info)
        if full or missing or time.time() - self.last_scan > SCAN_EVERY:
            self.scanning = True
            self.on_change(False)
            try:
                found = scan(extra_ips=[ip for _, ip in targets])
            finally:
                self.scanning = False
                self.last_scan = time.time()
            with self.lock:
                for mac, v in list(self.seen.items()):
                    if mac not in found and mac not in {d["mac"] for d in self.adopted}:
                        del self.seen[mac]          # not on the network any more
                for info in found.values():
                    c, l = self._apply(info)
                    changed, layout = changed or c, layout or l
                for mac in missing:
                    if mac not in found and self.online.get(mac, True):
                        name = next(d.get("name") for d in self.adopted if d["mac"] == mac)
                        self.log(f"{name} is offline (not found on the network)")
                        self.online[mac], changed = False, True
            changed = True                          # scanning flag / discovered list changed
        if changed:
            with self.lock:
                self._save()
            self.on_change(layout)

    def run(self, stop_flag):
        self.check(full=True)
        while not stop_flag():
            time.sleep(CHECK_EVERY)
            if stop_flag():                             # replaced while it slept: not one more check
                return
            try:
                self.check()
            except Exception as e:                  # never let discovery die
                self.log(f"! device check failed: {e!r}")

    def adopt(self, mac):
        self._for_a_change()
        with self.lock:
            if any(d["mac"] == mac for d in self.adopted):
                return self.find(mac)
            info = self.seen.get(mac)
            if info is None:
                raise KeyError(mac)
            self.adopted.append({"mac": mac, "name": info["name"], "ip": info["ip"], "strips": info["strips"]})
            self.online[mac] = True
            self._save()
        self.on_change(True)
        return info

    def forget(self, mac):
        self._for_a_change()
        with self.lock:
            d = next((d for d in self.adopted if d["mac"] == mac), None)
            if d is None:
                raise KeyError(mac)
            self.adopted.remove(d)
            self.online.pop(mac, None)
            self._save()
        self.on_change(True)
        return d
