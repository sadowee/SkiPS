"""Exports one design for the Claude Design canvas: python3 design/canvas.py <design> <folder> [file prefix]"""
import sys
from pathlib import Path
design, to, pre = sys.argv[1], Path(sys.argv[2]), (sys.argv[3:] or [''])[0]
sys.path.insert(0, str(Path(__file__).parent / design))
import build, json
boards = {}; cols = len(build.SCREENS) // 2  # light on top, dark below
for i, (n, (title, body)) in enumerate(build.SCREENS.items()):
    f = f'{pre}{n}.dc.html'; boards[f] = {'x': i % cols * 470, 'y': i // cols * 960, 'w': build.W, 'h': build.H, 'title': title, 'page': design, 'radius': 0, 'is_interactive': True}
    (to / f).write_text(f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="{build.FONT}">
<style>body{{margin:0}}
{build.CSS}</style>
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{build.W},"height":{build.H}}}}}'>
class Component extends DCLogic {{ renderVals() {{ return {{}}; }} }}
</script>
</body>
</html>
""")
c = json.load(open(to / 'canvas.json'))
c['pages'] = [p for p in c['pages'] if p['id'] != design] + [{'id': design, 'name': design.replace('-', ' ').capitalize()}]
c['boards'].update(boards); c['launch'] = {'page': design, 'view': 'canvas'}; c['order'] = list(c['boards']); json.dump(c, open(to / 'canvas.json', 'w'))
