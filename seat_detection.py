"""
Stone-seat detection for jewelry STLs  —  v3
KEY FIXES vs v2:
  - merge_vertices() called FIRST (STL has no shared verts → BFS was broken)
  - radius_max_frac raised 0.06 → 0.18  (large solitaire seats were rejected)
  - radius_min_frac lowered 0.006 → 0.004 (tiny pave seats were missed)
  - percentile raised 2.0 → 2.5
  - min_cluster_size lowered 18 → 15
  - min_depth_to_radius lowered 0.15 → 0.12
  - max_rim_dev raised 0.55 → 0.60
  - overlap_frac tightened 0.60 → 0.55 (fewer duplicates kept)
  - absolute concavity floor lowered 0.02 → 0.015
  - max_seats raised 32 → 64
"""

from __future__ import annotations
import numpy as np
import trimesh

SEAT_DETECTION_VERSION = 3


def _concavity_score(mesh) -> np.ndarray:
    edges = np.asarray(mesh.edges_unique, dtype=np.int64)
    if edges.size == 0:
        return np.zeros(len(mesh.vertices), dtype=np.float64)

    verts   = np.asarray(mesh.vertices,      dtype=np.float64)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float64)
    a, b    = edges[:, 0], edges[:, 1]
    e_ab    = verts[b] - verts[a]
    elen    = np.linalg.norm(e_ab, axis=1)
    safe    = np.where(elen > 1e-12, elen, 1.0)

    proj_a = np.einsum("ij,ij->i",  e_ab, normals[a]) / safe
    proj_b = np.einsum("ij,ij->i", -e_ab, normals[b]) / safe

    n         = len(verts)
    score_sum = np.zeros(n, dtype=np.float64)
    count     = np.zeros(n, dtype=np.float64)
    np.add.at(score_sum, a, proj_a)
    np.add.at(score_sum, b, proj_b)
    np.add.at(count, a, 1.0)
    np.add.at(count, b, 1.0)

    out     = np.zeros(n, dtype=np.float64)
    nz      = count > 0
    out[nz] = score_sum[nz] / count[nz]
    return out


def _cluster_concave_vertices(mesh, seat_mask, min_cluster_size):
    adj     = mesh.vertex_neighbors
    visited = np.zeros(len(mesh.vertices), dtype=bool)
    clusters = []

    for start in np.flatnonzero(seat_mask):
        if visited[start]:
            continue
        stack   = [int(start)]
        visited[start] = True
        cluster = []
        while stack:
            v = stack.pop()
            cluster.append(v)
            for u in adj[v]:
                u = int(u)
                if not visited[u] and seat_mask[u]:
                    visited[u] = True
                    stack.append(u)
        if len(cluster) >= min_cluster_size:
            clusters.append(np.asarray(cluster, dtype=np.int64))
    return clusters


def _seat_from_cluster(mesh, cluster_idx, *, rim_quantile=0.75, rim_band=0.25):
    verts    = mesh.vertices[cluster_idx]
    vnormals = mesh.vertex_normals[cluster_idx]
    if len(verts) < 4:
        return None

    centroid = verts.mean(axis=0)
    normal   = vnormals.mean(axis=0)
    nlen     = float(np.linalg.norm(normal))
    if nlen < 1e-8:
        return None
    normal /= nlen

    offsets   = verts - centroid
    along_n   = offsets @ normal
    in_plane  = offsets - np.outer(along_n, normal)
    rim_dists = np.linalg.norm(in_plane, axis=1)

    if rim_dists.size == 0 or rim_dists.max() < 1e-9:
        return None

    radius = float(np.quantile(rim_dists, rim_quantile))
    if radius < 1e-9:
        return None

    rim_mean        = float(rim_dists.mean())
    rim_std         = float(rim_dists.std())
    circularity_dev = rim_std / rim_mean if rim_mean > 1e-9 else 1.0

    rim_height    = float(np.quantile(along_n, 0.85))
    bottom_height = float(np.quantile(along_n, 0.05))
    depth         = max(0.0, rim_height - bottom_height)

    rim_threshold = float(np.quantile(along_n, 1.0 - rim_band))
    rim_mask      = along_n >= rim_threshold
    if int(rim_mask.sum()) >= 3:
        rim_center = verts[rim_mask].mean(axis=0)
    else:
        rim_center = centroid + normal * depth

    return {
        "center":          [float(centroid[0]),   float(centroid[1]),   float(centroid[2])],
        "rim_center":      [float(rim_center[0]), float(rim_center[1]), float(rim_center[2])],
        "normal":          [float(normal[0]),     float(normal[1]),     float(normal[2])],
        "radius":          radius,
        "depth":           depth,
        "circularity_dev": circularity_dev,
        "vertex_count":    int(len(cluster_idx)),
    }


def _spatial_dedupe(seats, *, overlap_frac=0.55):
    if not seats:
        return []
    scored = sorted(seats, key=lambda s: -(s["depth"] * s["vertex_count"] ** 0.5))
    kept = []
    for s in scored:
        c = np.asarray(s["rim_center"])
        r = s["radius"]
        clash = any(
            np.linalg.norm(c - np.asarray(k["rim_center"])) < overlap_frac * (r + k["radius"])
            for k in kept
        )
        if not clash:
            kept.append(s)
    return kept


def detect_stone_seats(
    stl_path: str,
    *,
    percentile: float          = 2.5,
    min_cluster_size: int      = 15,
    min_depth_to_radius: float = 0.12,
    max_rim_dev: float         = 0.60,
    radius_min_frac: float     = 0.004,
    radius_max_frac: float     = 0.18,
    max_seats: int             = 64,
) -> list[dict]:
    mesh = trimesh.load(stl_path, force="mesh")
    if mesh is None or mesh.is_empty or len(mesh.vertices) == 0:
        return []

    # THE KEY FIX — weld vertices before anything else
    mesh.merge_vertices(merge_tex=True)
    mesh.remove_duplicate_faces()
    mesh.remove_degenerate_faces()

    if len(mesh.vertices) == 0:
        return []

    scale      = float(mesh.scale) or 1.0
    radius_min = scale * radius_min_frac
    radius_max = scale * radius_max_frac

    score = _concavity_score(mesh)
    if score.size == 0:
        return []

    threshold = float(np.percentile(score, 100.0 - percentile))
    threshold = max(threshold, 0.015)
    seat_mask = score > threshold
    if int(seat_mask.sum()) < min_cluster_size:
        return []

    clusters = _cluster_concave_vertices(mesh, seat_mask, min_cluster_size)
    if not clusters:
        return []

    candidates = []
    for cluster_idx in clusters:
        seat = _seat_from_cluster(mesh, cluster_idx)
        if seat is None:
            continue
        r = seat["radius"]
        if r < radius_min or r > radius_max:
            continue
        if seat["depth"] < min_depth_to_radius * r:
            continue
        if seat["circularity_dev"] > max_rim_dev:
            continue
        candidates.append(seat)

    if not candidates:
        return []

    deduped = _spatial_dedupe(candidates, overlap_frac=0.55)
    deduped.sort(key=lambda s: -(s["depth"] * s["vertex_count"] ** 0.5))
    return deduped[:max_seats]