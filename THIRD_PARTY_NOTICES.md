# Third-Party Notices

EvoRealm's original source code and first-party procedural/visual assets are licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE).
EvoRealm bundles the following permissive third-party open-source components and public-domain (`CC0 1.0`) assets, which remain under their respective original licenses:

---

## 1. Three.js (`r187`)
- **Location**: `src/evorealm/studio/web/vendor/three/`
- **License**: MIT License (`src/evorealm/studio/web/vendor/three/LICENSE`)
- **Copyright**: Copyright © 2010–2026 three.js authors

```text
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

---

## 2. Poly Haven & CC0 1.0 PBR Material Textures & HDR Environment
- **Location**: `src/evorealm/studio/web/assets/pbr/` (S25 procedural remix provenance and source SHA-256 digests documented in `src/evorealm/s25_pbr_SOURCES.md`)
- **License**: [Creative Commons CC0 1.0 Universal (Public Domain Dedication)](https://creativecommons.org/publicdomain/zero/1.0/)
- **Included Material Sets**:
  - *Granite Tile 03* — Charlotte Baglioni (`bdb28bea17413f1a05b0498b43e9f61f253bb72d753d3bf6b555cbf5f3c9b1b4`) -> `granite_walkway_*`, `s25/granite_walkway_*`
  - *Clay Floor 001* — Dimitrios Savva & Rico Cilliers (`e8317f242a8260676ac6fa9c5370abe359520f201f22ca10bf5cdd47ee5b0481`) -> `rammed_earth_*`, `terracotta_clay_*`, `s25/rammed_earth_*`, `s25/terracotta_clay_*`
  - *Brown Mud Dry* — Rob Tuytel (`a56281b644de614787340f3db45e28d2f72ec32fc19a442f99002bae0ab11398`) -> `excavation_silt_*`, `s25/rammed_earth_*`
  - *Grey Plaster* — Rob Tuytel (`dcf34c5f3801cc43189f0edae3c430b602c827956e9d6ce4b89a85e53e952da9`) -> `hall_wall_*`, `qin_brick_*`, `terracotta_armor_*`, `aged_wood_*`
  - *Interior Exhibition Hall Equirectangular Environment* (`museum_hall_1k.hdr`) — Poly Haven (`CC0 1.0`)

---

## 3. Ambient Acoustic Beds & Crowd Foley (`CC0 1.0` / Synthetic)
- **Location**: `src/evorealm/studio/web/assets/*.mp3` (`crowd_hall.mp3`, `crowd_peak.mp3`, `cough.mp3`, `pass.mp3`, `hmm.mp3`, `guide.mp3`)
- **License**: Public Domain (`CC0 1.0`) / First-party synthetic room-tone & foley beds for reproducible acoustic bleed simulation (zero identifiable real-person recordings).
