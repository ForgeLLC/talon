import json
import os
from pathlib import Path
import runpy
import sys

if __name__ == "__main__":
    from concurrent.futures import ThreadPoolExecutor
    root = Path.cwd()
    tools = Path(__file__).resolve().parent
    engine = runpy.run_path(str(tools / "office.py"))["serve"]
    request = json.load(sys.stdin)
    other = request.pop("parallel", None)
    def run(item):
        return engine(item, str(root), str(tools))
    if other:
        with ThreadPoolExecutor(2) as pool:
            pair = list(pool.map(run, [request, dict(request, path=other)]))
        rows = []
        for n, item in enumerate(pair):
            rows.extend([str(n + 1) + " ·", *item.get("rows", [item.get("error", "Error")])])
        result = {"rows": rows}
    else:
        result = run(request)
    print(json.dumps(result, ensure_ascii=False))
