"""아카라이브 HTML 빌드 도우미 — 배경 띠, 다크 테마 보정, 한 줄 압축, 검사, 미리보기.

run_python 에서 `exec(open('skills/<id>/scripts/arca_build.py', encoding='utf-8').read())` 로
불러 쓴다. 색·크기는 호출하는 쪽의 상수(팔레트)로 넘긴다 — 이 파일에는 특정 봇의 색이 없다.

    PAL = dict(base='#101418', surface='#1a2026', text='#d8d8d8')   # 역할별 색 (예시)
    blocks = [title_html, cast_html, gallery_html]                    # 블록 = 띠 하나
    html = build(blocks, PAL)                                          # 띠 + 보정 + 압축 + 검사
    write_outputs(html, 'out/showcase')                                # .md(붙여넣기) + .html(미리보기)

규칙의 근거는 같은 스킬의 references/arca-html.md '배경과 다크 테마', '이미지 배치' 절.
"""
import re
from pathlib import Path

# 아카라이브 다크 테마 페이지 배경. 다크 테마 스크립트는 이 색 기준 대비로 배경·글자색을 지운다.
DARK_PAGE = '#222222'
# 배경이 없는 요소의 어두운 글자색이 지워지지 않게 붙이는 거의 투명한 배경.
GUARD = 'background-color:rgba(0,0,0,0.004)'
# 새니타이저가 지우는 것. 결과에 남아 있으면 build() 가 멈춘다.
BLOCKED = ('display:flex', 'display:grid', 'position:', 'z-index', 'overflow', 'gap:', 'transform',
           'opacity', 'filter:', 'clip-path', '<!--', 'var(', '<style', '<script', '@media')
HEX = re.compile(r'#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?')


def _lum(hexcol):
    h = hexcol.lstrip('#')
    if len(h) == 3:
        h = ''.join(ch * 2 for ch in h)
    rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    rgb = [v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4 for v in rgb]
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]


def contrast(a, b=DARK_PAGE):
    la, lb = _lum(a), _lum(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def arca_safe(html):
    """다크 테마 스크립트와 에디터 변환에 맞춘 후처리.
    - 밝은 단색 배경(#222 대비 6 초과)은 다크 테마에서 initial 로 지워진다 → 같은 색 그라디언트로
    - 어두운 글자색(#222 대비 3 미만)은 자기 배경이 없으면 지워진다 → GUARD 배경을 덧붙인다
    - 태그 사이 줄바꿈·공백은 에디터가 빈 문단으로 만들 수 있다 → 모두 없앤다"""
    def fix(m):
        decl = [d.strip() for d in m.group(1).split(';') if d.strip()]
        out, solid = [], False
        for d in decl:
            k, _, v = d.partition(':')
            k, v = k.strip(), v.strip()
            if k in ('background', 'background-color') and HEX.fullmatch(v):
                if contrast(v) > 6:
                    out.append(f'background:linear-gradient({v},{v})')
                    continue
                solid = True
            if k in ('background', 'background-color') and v.startswith(('rgba(', 'rgb(')):
                solid = True
            out.append(f'{k}:{v}')
        colors = [d.partition(':')[2].strip() for d in out if d.partition(':')[0].strip() == 'color']
        dark = any(HEX.fullmatch(c) and contrast(c) < 3 for c in colors)
        if dark and not solid:
            out.append(GUARD)
        return 'style="' + ';'.join(out) + ';"'
    html = re.sub(r'style="([^"]*)"', fix, html)
    html = re.sub(r'\s*\n\s*', ' ', html)
    html = re.sub(r'>\s+<', '><', html)
    return html.strip()


def band(inner, pal, first=False, last=False, pad_x=10, size=14):
    """블록 하나를 전체 폭 띠로 감싼다. 바깥 틀 하나의 배경은 아카라이브에서 살아남지 않으므로
    배경은 띠마다 직접 준다. 첫 띠만 위 여백·그라디언트, 마지막 띠만 아래 여백 — 이어 붙으면 한 판처럼 보인다."""
    base = pal['base']
    top = f"linear-gradient(180deg,{pal.get('surface', base)} 0%,{base} 100%)" if first \
        else f'linear-gradient(180deg,{base},{base})'
    pad = f'{26 if first else 0}px {pad_x}px {18 if last else 1}px {pad_x}px'
    return (f'<div style="background:{top};padding:{pad};color:{pal["text"]};font-size:{size}px;line-height:1.7;">'
            f'{inner}</div>')


def figure(src, caption, width, pal, border='1px solid rgba(255,255,255,0.15)', margin=4, alt=''):
    """고정 px 폭 이미지 + 캡션. % 폭은 미리보기에서 복사해 붙이는 순간 px 로 굳으므로 처음부터 px.
    text-align:center 부모 안에 나란히 두면 PC 에서는 여러 열, 모바일에서는 한 열로 접힌다."""
    inner = width - 2 if border else width
    cap = (f'<div style="font-size:11px;color:{pal.get("mute", pal["text"])};text-align:center;padding:2px 0;">'
           f'{caption}</div>') if caption else ''
    return (f'<div style="display:inline-block;width:{width}px;vertical-align:top;margin:{margin}px;">'
            f'<img src="{src}" alt="{alt or caption}" style="width:{inner}px;'
            + (f'border:{border};' if border else '') + f'">{cap}</div>')


def gallery(figures):
    """figure() 들을 가운데 정렬 줄로. 줄바꿈은 브라우저가 폭에 맞춰 한다."""
    return '<div style="text-align:center;">' + ''.join(figures) + '</div>'


def kv(key, value, pal):
    """키-값 한 줄. 표는 모바일에서 오른쪽으로 넘치므로 제목을 위에 둔 div 로 쓴다."""
    return (f'<div style="padding:8px 4px;border-bottom:1px solid rgba(127,127,127,0.3);">'
            f'<div style="font-size:12px;font-weight:700;color:{pal.get("accent", pal["text"])};">{key}</div>'
            f'<div style="font-size:13px;line-height:1.7;">{value}</div></div>')


def check(html, phone=360, side_padding=40):
    """새니타이저가 지울 것, 짝이 안 맞는 div, 폰 폭을 넘는 고정 폭을 찾는다. 문제 목록을 돌려준다."""
    problems = [f'차단 구문: {bad}' for bad in BLOCKED if bad in html]
    if html.count('<div') != html.count('</div>'):
        problems.append(f"div 짝 불일치: 열기 {html.count('<div')} / 닫기 {html.count('</div>')}")
    limit = phone - side_padding
    wide = sorted({int(w) for w in re.findall(r'(?<![-\w])width:(\d+)px', html) if int(w) > limit})
    if wide:
        problems.append(f'폰({phone}px)에서 넘칠 수 있는 고정 폭: {wide}px — {limit}px 이하로')
    if re.search(r'(?<![-\w])width:\d+%', html):
        problems.append('% 폭: 미리보기에서 복사해 붙이면 그때 폭의 px 로 굳는다 — px 로 쓸 것')
    return problems


def build(blocks, pal, pad_x=10, size=14):
    """블록 목록 → 띠 → 다크 테마 보정·압축 → 검사. 문제가 있으면 멈춘다."""
    for b in blocks:
        if b.count('<div') != b.count('</div>'):
            raise ValueError('블록 안 div 짝이 맞지 않습니다: ' + b[:80])
    html = arca_safe(''.join(band(b, pal, i == 0, i == len(blocks) - 1, pad_x, size)
                             for i, b in enumerate(blocks)))
    problems = check(html)
    if problems:
        raise ValueError('아카라이브에서 깨질 부분:\n- ' + '\n- '.join(problems))
    return html


def write_outputs(html, stem, title='preview'):
    """<stem>.md = 붙여넣을 HTML 한 줄, <stem>.html = 아카 다크 페이지를 흉내 낸 미리보기
    (details 는 펼쳐서). 미리보기를 브라우저로 열어 화면을 복사해 붙이면 이미지가 아카 CDN 으로 다시 올라간다."""
    p = Path(stem)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.with_suffix('.md').write_text(html + '\n', encoding='utf-8')
    preview = html.replace('<details>', '<details open>')
    p.with_suffix('.html').write_text(
        '<!doctype html>\n<html lang="ko"><head><meta charset="utf-8">'
        f'<meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title></head>'
        '<body style="margin:0;background:#2a2a2a;"><div style="max-width:960px;margin:0 auto;padding:16px;">'
        + preview + '</div></body></html>\n', encoding='utf-8')
    return str(p.with_suffix('.md')), str(p.with_suffix('.html'))
