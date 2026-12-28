# Fonts for the redesign (phase 12)

The three typefaces of the site, self-hosted so the app needs no internet. Downloaded on 2026-12-14
from Google Fonts (css2 API, woff2, `latin` and `latin-ext` subsets, which cover English and Swedish). All three are
under the SIL Open Font License 1.1; the licence texts are the `OFL-*.txt` files, from `github.com/google/fonts`.

| Family | Weights | Files |
|---|---|---|
| Space Grotesk | 400–700 (variable) | `space-grotesk-400-700-latin.woff2`, `-latin-ext.woff2` |
| Inter | 400–700 (variable) | `inter-400-700-latin.woff2`, `-latin-ext.woff2` |
| DM Mono | 400, 500 | `dm-mono-400-latin.woff2`, `dm-mono-500-latin.woff2`, and the `-latin-ext` files |

`fonts.css` has the `@font-face` rules with Google's `unicode-range` per subset; link it from the pages instead of the
Google Fonts link for Alegreya. Not linked yet: that is part of phase 12. Check that the server sends `.woff2` as
`font/woff2` (Python's `mimetypes` on Windows may not know it; add it next to the MediaPipe types in `server.py`).

SHA-256:

```
e1896b13b2b1bb112fac2f9571bd6c40e118746e77a4511edbf43fbb41bf3e1e  dm-mono-400-latin.woff2
a52e19ebe0398c9c0f8fa28a0c5e9a6bc324f35d9f0881c9aa407d10af447175  dm-mono-400-latin-ext.woff2
9964608a849396bd00c4bfd7034afe03486469dcf20b4f6b8cbdfdd310369951  dm-mono-500-latin.woff2
8711f938c3f04f91e35ae64ebc7f2eecd800d2ae1c3542f6c837c758a50422f5  dm-mono-500-latin-ext.woff2
7607354f1c7c3affaa83d5efbc70b35528d5f4a9d2976f5537c21a5ffc9caa90  inter-400-700-latin.woff2
8bfb02595f5ea5b0869793008207c2b3cd9f8bebb4760c53f761c23c5d80b110  inter-400-700-latin-ext.woff2
0640890476fc1198ab4de571fb658de443c4d85b66466ec09534a8737ab1ce9d  space-grotesk-400-700-latin.woff2
952dddb45d2f96f71cbf3b7f510b24379afc3c89ea02fcf89d377b45d62c0166  space-grotesk-400-700-latin-ext.woff2
```
