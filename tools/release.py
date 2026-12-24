"""Новая версия: меняет номер в sw.js и index.html, по нему установленные приложения обновляются сами."""
import pathlib, re
sw, page = pathlib.Path('sw.js'), pathlib.Path('index.html')
n = int(re.search(r"map2-app-(\d+)", sw.read_text()).group(1)) + 1
sw.write_text(re.sub(r"map2-app-\d+", f"map2-app-{n}", sw.read_text(), count=1))
page.write_text(re.sub(r"\?v=\d+", f"?v={n}", page.read_text()))
print('версия', n)
