import json, struct, sys, io
path = sys.argv[1]
PARENT = 'fountain-square-site-a'
REMOVE = set(sys.argv[2:])
data = open(path, 'rb').read()
magic, ver, length = struct.unpack_from('<III', data, 0)
assert magic == 0x46546C67, 'not glb'
clen, ctype = struct.unpack_from('<II', data, 12)
assert ctype == 0x4E4F534A
j = json.loads(data[20:20+clen].decode('utf-8'))
rest = data[20+clen:]            # BIN chunk as-is (header + data)
nodes = j['nodes']
parent = None
for i, n in enumerate(nodes):
    if n.get('name') == PARENT:
        parent = i; break
assert parent is not None, 'parent not found'
kids = nodes[parent].get('children', [])
kept, removed = [], []
for c in kids:
    nm = nodes[c].get('name', '')
    if nm in REMOVE:
        removed.append(nm)
    else:
        kept.append(c)
nodes[parent]['children'] = kept
missing = REMOVE - set(removed)
assert not missing, f'missing: {missing}'
print('unlinked', len(removed), 'children; kept', len(kept))
# 重写 JSON chunk 并保持 BIN 原样
js = json.dumps(j, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
pad = (4 - (len(js) % 4)) % 4
js += b' ' * pad
total = 12 + 8 + len(js) + len(rest)
with open(path, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, ver, total))
    f.write(struct.pack('<II', len(js), 0x4E4F534A))
    f.write(js)
    f.write(rest)
print('written', path, 'size', total)
