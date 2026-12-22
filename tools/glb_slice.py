# -*- coding: utf-8 -*-
"""星射击 · 从合并后的 GLB 中按世界坐标剔除某区域内的三角面（只把索引改成退化三角形，BIN 大小不变）。
用法: python tools/glb_slice.py <glb> <z_min> <z_max> <x_abs_max>
命中条件：三角形的三个顶点都满足 z >= z_min、z <= z_max、|x| <= x_abs_max。
"""
import json, struct, sys

path, zmin, zmax, xmax = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4])
data = bytearray(open(path, 'rb').read())
magic, ver, total = struct.unpack_from('<III', data, 0)
assert magic == 0x46546C67 and total == len(data)
clen, ctype = struct.unpack_from('<II', data, 12)
assert ctype == 0x4E4F534A
j = json.loads(data[20:20+clen].decode('utf-8'))
bin_start = 20 + clen + 8
blen, btype = struct.unpack_from('<II', data, 20 + clen)
assert btype == 0x004E4942
nodes, meshes, accs, bvs, mats = j['nodes'], j['meshes'], j['accessors'], j['bufferViews'], j['materials']

def read_pos(ai):
    a = accs[ai]; bv = bvs[a['bufferView']]
    start = bin_start + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride') or 12
    return [struct.unpack_from('<3f', data, start + i * stride) for i in range(a['count'])]

def idx_fmt(ai):
    a = accs[ai]; bv = bvs[a['bufferView']]
    ctype = a['componentType']
    fmt, sz = {5123: ('<H', 2), 5125: ('<I', 4), 5121: ('<B', 1)}[ctype]
    start = bin_start + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride') or sz
    return a, start, stride, fmt, sz

total_removed = 0
for ni, n in enumerate(nodes):
    if 'mesh' not in n or n.get('name') != 'zz_generated':
        continue
    for pi, p in enumerate(meshes[n['mesh']]['primitives']):
        pos = read_pos(p['attributes']['POSITION'])
        a, start, stride, fmt, sz = idx_fmt(p['indices'])
        n_idx = a['count']
        idx = [struct.unpack_from(fmt, data, start + i * stride)[0] for i in range(n_idx)]
        removed = 0
        for t in range(0, n_idx - 2, 3):
            tri = (idx[t], idx[t+1], idx[t+2])
            ok = True
            for vi in tri:
                x, y, z = pos[vi]
                if not (zmin <= z <= zmax and abs(x) <= xmax):
                    ok = False; break
            if ok:
                struct.pack_into(fmt, data, start + t * stride, tri[0])
                struct.pack_into(fmt, data, start + (t+1) * stride, tri[0])
                struct.pack_into(fmt, data, start + (t+2) * stride, tri[0])
                removed += 1
        if removed:
            mat = mats[p['material']]['name'] if 'material' in p else '-'
            print(f'prim {pi} ({mat}): removed {removed} / {n_idx // 3} tris')
            total_removed += removed
print('total removed triangles:', total_removed)
open(path, 'wb').write(data)
