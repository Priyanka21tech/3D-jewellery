"""
Stone-seat detection for jewelry STLs.

Approach (geometric concavity, "approach A" from the design):

1. Load the STL with trimesh.
2. Compute a dependency-free per-vertex concavity score: for each vertex v,
   project the edge vectors to its neighbours onto v's outward normal, divided
   by edge length. On a convex hill the neighbours sit *below* the tangent
   plane (negative score); at the bottom of a bowl they sit *above* it
   (positive score). This is proportional to mean curvature, scale-invariant,
   and computed entirely with numpy — no rtree / spatial index required.
3. Threshold the top percentile of concavity to get candidate seat vertices.
4. Cluster those vertices via vertex-adjacency DFS: each connected concave
   patch is one candidate seat.
5. For each cluster fit a seat: centroid = center, mean of vertex normals =
   facing normal, mean in-plane distance = rim radius, max along-normal depth
   = seat depth.
6. Filter clusters whose radius is implausibly small (mesh noise) or large
   (the entire ring band).

Returns a list of {center, normal, radius, depth, vertex_count} dicts in the
mesh's native coordinate space — same coordinates the Three.js viewer sees.
"""

from __future__ import annotations

import numpy as np
import trimesh


def _concavity_score(mesh) -> np.ndarray:
    """Per-vertex concavity score; positive = concave (bowl), negative = convex.

    Uses only mesh.edges_unique and vertex_normals — no spatial index required.
    Each vertex's score is the average of (edge_to_neighbour . outward_normal) /
    edge_length over all incident edges, giving a roughly scale-invariant value
    in [-1, 1] that tracks mean curvature.
    """
    edges = np.asarray(mesh.edges_unique, dtype=np.int64)
    if edges.size == 0:
        return np.zeros(len(mesh.vertices), dtype=np.float64)

    verts = np.asarray(mesh.vertices, dtype=np.float64)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float64)

    a = edges[:, 0]
    b = edges[:, 1]
    e_ab = verts[b] - verts[a]                 # vector a -> b
    edge_len = np.linalg.norm(e_ab, axis=1)
    safe_len = np.where(edge_len > 1e-12, edge_len, 1.0)

    # Project both endpoints' incident edge onto their own normal.
    proj_a = np.einsum("ij,ij->i", e_ab, normals[a]) / safe_len
    proj_b = np.einsum("ij,ij->i", -e_ab, normals[b]) / safe_len

    n = len(verts)
    score_sum = np.zeros(n, dtype=np.float64)
    count = np.zeros(n, dtype=np.float64)
    np.add.at(score_sum, a, proj_a)
    np.add.at(score_sum, b, proj_b)
    np.add.at(count, a, 1.0)
    np.add.at(count, b, 1.0)

    out = np.zeros(n, dtype=np.float64)
    nz = count > 0
    out[nz] = score_sum[nz] / count[nz]
    return out


def detect_stone_seats(
    stl_path: str,
    *,
    percentile: float = 8.0,
    min_cluster_size: int = 6,
    radius_min_frac: float = 0.005,
    radius_max_frac: float = 0.25,
    max_seats: int = 64,
):
    mesh = trimesh.load(stl_path, force="mesh")
    if mesh is None or mesh.is_empty or len(mesh.vertices) == 0:
        return []

    scale = float(mesh.scale) or 1.0

    score = _concavity_score(mesh)
    if score.size == 0:
        return []

    # Top `percentile`% of concavity values mark candidate seat vertices.
    threshold = float(np.percentile(score, 100.0 - percentile))
    seat_mask = score > threshold
    if int(seat_mask.sum()) < min_cluster_size:
        return []

    adj = mesh.vertex_neighbors  # list[np.ndarray] of neighbor indices
    visited = np.zeros(len(mesh.vertices), dtype=bool)
    clusters: list[np.ndarray] = []

    seed_indices = np.flatnonzero(seat_mask)
    for start in seed_indices:
        if visited[start]:
            continue
        # Iterative DFS through adjacent concave vertices.
        stack = [int(start)]
        visited[start] = True
        cluster: list[int] = []
        while stack:
            v = stack.pop()
            cluster.append(v)
            for u in adj[v]:
                u_int = int(u)
                if not visited[u_int] and seat_mask[u_int]:
                    visited[u_int] = True
                    stack.append(u_int)
        if len(cluster) >= min_cluster_size:
            clusters.append(np.asarray(cluster, dtype=np.int64))

    if not clusters:
        return []

    seats = []
    for cluster_idx in clusters:
        verts = mesh.vertices[cluster_idx]
        normals = mesh.vertex_normals[cluster_idx]

        center = verts.mean(axis=0)
        normal = normals.mean(axis=0)
        nlen = float(np.linalg.norm(normal))
        if nlen < 1e-8:
            continue
        normal = normal / nlen

        offsets = verts - center
        along_n = offsets @ normal
        in_plane = offsets - np.outer(along_n, normal)
        rim_dists = np.linalg.norm(in_plane, axis=1)
        radius = float(rim_dists.mean())
        depth = float(-along_n.min())

        if radius < scale * radius_min_frac:
            continue
        if radius > scale * radius_max_frac:
            continue

        seats.append({
            "center": [float(center[0]), float(center[1]), float(center[2])],
            "normal": [float(normal[0]), float(normal[1]), float(normal[2])],
            "radius": radius,
            "depth": depth,
            "vertex_count": int(len(cluster_idx)),
        })

    seats.sort(key=lambda s: -s["vertex_count"])
    return seats[:max_seats]
