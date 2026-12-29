"""Deterministic text perturbations for scripted TourSim questions."""

import hashlib
import random
import re
import unicodedata

HOMOPHONES = {
    "兵马俑": "兵马用", "将军俑": "将军用", "彩绘": "菜会", "战车": "站车",
    "一号坑": "一好坑", "修复": "修护", "青铜": "清同", "陶器": "淘气",
    "碎片": "碎骗", "军阵": "军镇",
}


def degrade(text: str, profile: str, route_sha: str, event_index: int) -> dict:
    if not text.strip() or profile not in ("clean", "light", "heavy"):
        raise ValueError("invalid ASR trial")
    ops = []
    result = dict(profile=profile, intended=text, sent=text, ops=ops)
    if not re.search("[㐀-䶿一-鿿]", text):
        ops.append("non_zh_skip")
        return result
    if profile == "clean":
        return result
    rng = random.Random(hashlib.sha256(f"{route_sha}:{event_index}".encode()).digest())
    filler = rng.choice(("嗯", "那个", "就是说"))
    heavy = profile == "heavy"
    # Select substitutions inside the retained text so truncation cannot erase them.
    body = text
    if heavy:
        body = "".join(c for c in text if not unicodedata.category(c).startswith("P")).strip() or "嗯"
        body = body[:max(1, round(len(body) * rng.uniform(.6, .8)))]
    matches = list(re.finditer("|".join(HOMOPHONES), body))
    rng.shuffle(matches)
    edits = {m.start(): (m.group(), HOMOPHONES[m.group()]) for m in matches[:2 if heavy else 1]}
    available = [i for i, c in enumerate(body) if "一" <= c <= "鿿"
                 and not any(j <= i < j + len(word) for j, (word, _) in edits.items())]
    while len(edits) < (2 if heavy else 1) and available:
        i = available.pop(rng.randrange(len(available)))
        edits[i] = (body[i], "的" if body[i] != "的" else "地")
    for i, (word, replacement) in sorted(edits.items(), reverse=True):
        body = body[:i] + replacement + body[i + len(word):]
        ops.append(f"{word}→{replacement}")
    ops.append("口头禅")
    if heavy:
        body = body[0] + body
        ops.extend(["叠词", "截尾", "去标点"])
    result["sent"] = filler + body
    return result
