"""
Stone-seat detection for jewelry STLs.

Approach (geometric concavity + bowl-shape filters):

1. Load the STL with trimesh.
2. Compute a per-vertex concavity score (positive = concave bowl).
3. Threshold the top percentile of concavity to get candidate seat vertices.
4. Cluster those vertices via vertex-adjacency DFS.
5. For each cluster, accept it as a seat ONLY if it looks like a real bowl:
       - depth / radius >= min_depth_to_radius      (not a flat crease)
       - rim circularity (std/mean) <= max_rim_dev  (roughly circular)
       - radius within plausible jewelry range
6. Compute a rim_center on the rim plane (where the stone's girdle should sit),
   not the cluster centroid (which lives at the bottom of the bowl).
7. Spatial NMS to drop near-duplicate clusters.

Result format (per seat):
    center, rim_center, normal, radius, depth, vertex_count

`rim_center` is the recommended placement point for the stone's girdle.
`center` is kept for backwards compatibility with older clients.
"""

from __future__ import annotations

import numpy as np
import trimesh

# Bumped whenever the detection contract or filter tuning changes so that
# the Flask cache (uploads_stl/seats/<base>.seats.json) is invalidated.
SEAT_DETECTION_VERSION = 2


def _concavity_score(mesh) -> np.ndarray:
    """Per-vertex concavity score; positive = concave (bowl), negative = convex."""
    edges = np.asarray(mesh.edges_unique, dtype=np.int64)
    if edges.size == 0:
        return np.zeros(len(mesh.vertices), dtype=np.float64)

    verts = np.asarray(mesh.vertices, dtype=np.float64)
    normals = np.asarray(mesh.vertex_normals, dtype=np.float64)

    a = edges[:, 0]
    b = edges[:, 1]
    e_ab = verts[b] - verts[a]
    edge_len = np.linalg.norm(e_ab, axis=1)
    safe_len = np.where(edge_len > 1e-12, edge_len, 1.0)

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


def _cluster_concave_vertices(mesh, seat_mask, min_cluster_size):
    """DFS over vertex adjacency, restricted to concave-flagged vertices."""
    adj = mesh.vertex_neighbors
    visited = np.zeros(len(mesh.vertices), dtype=bool)
    clusters: list[np.ndarray] = []

    seed_indices = np.flatnonzero(seat_mask)
    for start in seed_indices:
        if visited[start]:
            continue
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
    return clusters


def _seat_from_cluster(mesh, cluster_idx, *, rim_quantile=0.75, rim_band=0.25):
    """Fit a bowl-shaped seat to one cluster of concave vertices.

    Returns a dict or None if the cluster is degenerate.

    `rim_quantile`: percentile of in-plane distances used as the rim radius
        (more robust than the mean — the mean of distances from a centroid
        underestimates the actual rim).
    `rim_band`: top fraction of vertices along +normal that count as the rim
        (used to compute rim_center — a point on the rim plane, where the
        stone's girdle should sit, rather than the cluster centroid which
        lives near the bottom of the bowl).
    """
    verts = mesh.vertices[cluster_idx]
    vnormals = mesh.vertex_normals[cluster_idx]
    if len(verts) < 4:
        return None

    centroid = verts.mean(axis=0)
    normal = vnormals.mean(axis=0)
    nlen = float(np.linalg.norm(normal))
    if nlen < 1e-8:
        return None
    normal = normal / nlen

    offsets = verts - centroid
    along_n = offsets @ normal                            # signed height along normal
    in_plane = offsets - np.outer(along_n, normal)
    rim_dists = np.linalg.norm(in_plane, axis=1)

    if rim_dists.size == 0 or rim_dists.max() < 1e-9:
        return None

    radius = float(np.quantile(rim_dists, rim_quantile))
    if radius < 1e-9:
        return None

    # Circularity: std of rim distances normalised by their mean. A perfect
    # circular rim has std/mean small; an elongated crease has it large.
    rim_mean = float(rim_dists.mean())
    rim_std = float(rim_dists.std())
    circularity_dev = rim_std / rim_mean if rim_mean > 1e-9 else 1.0

    # Depth = distance from rim plane down to the deepest cluster vertex along -normal.
    # The rim plane lives near max(along_n) (vertices furthest along +normal).
    rim_height = float(np.quantile(along_n, 0.85))
    bottom_height = float(np.quantile(along_n, 0.05))
    depth = max(0.0, rim_height - bottom_height)

    # rim_center: average of vertices in the top `rim_band` fraction along +normal.
    # That's the centroid of the vertices forming the rim of the bowl — where the
    # stone girdle should land. Falls back to centroid + normal*depth if too few.
    rim_threshold = float(np.quantile(along_n, 1.0 - rim_band))
    rim_mask = along_n >= rim_threshold
    if int(rim_mask.sum()) >= 3:
        rim_center = verts[rim_mask].mean(axis=0)
    else:
        rim_center = centroid + normal * depth

    return {
        "center": [float(centroid[0]), float(centroid[1]), float(centroid[2])],
        "rim_center": [float(rim_center[0]), float(rim_center[1]), float(rim_center[2])],
        "normal": [float(normal[0]), float(normal[1]), float(normal[2])],
        "radius": radius,
        "depth": depth,
        "circularity_dev": circularity_dev,
        "vertex_count": int(len(cluster_idx)),
    }


def _spatial_dedupe(seats, *, overlap_frac=0.6):
    """Drop seats whose rim_center sits inside another (already-kept) seat.

    Two seats overlap when ‖c_i − c_j‖ < overlap_frac * (r_i + r_j). Keep the
    higher-scoring seat (we sort by depth*sqrt(verts) which favours real,
    deep, well-supported bowls over shallow noise blobs).
    """
    if not seats:
        return []
    scored = sorted(
        seats,
        key=lambda s: -(s["depth"] * (s["vertex_count"] ** 0.5)),
    )
    kept: list[dict] = []
    for s in scored:
        c = np.asarray(s["rim_center"])
        r = s["radius"]
        clash = False
        for k in kept:
            kc = np.asarray(k["rim_center"])
            kr = k["radius"]
            if np.linalg.norm(c - kc) < overlap_frac * (r + kr):
                clash = True
                break
        if not clash:
            kept.append(s)
    return kept


def detect_stone_seats(
    stl_path: str,
    *,
    percentile: float = 2.0,
    min_cluster_size: int = 18,
    min_depth_to_radius: float = 0.15,
    max_rim_dev: float = 0.55,
    radius_min_frac: float = 0.006,
    radius_max_frac: float = 0.06,
    max_seats: int = 32,
):
    """Detect plausible stone seats on a jewelry STL.

    Tuned defaults: aimed at typical jhumka / ring meshes (mesh.scale ~ 10–30 mm,
    stone seats r ~ 0.2–1.0 mm, depth ~ 30–100% of radius). Adjust thresholds
    via kwargs for unusual scales (e.g. raw-mm vs. meter-scale STL).
    """
    mesh = trimesh.load(stl_path, force="mesh")
    if mesh is None or mesh.is_empty or len(mesh.vertices) == 0:
        return []

    scale = float(mesh.scale) or 1.0
    radius_min = scale * radius_min_frac
    radius_max = scale * radius_max_frac

    score = _concavity_score(mesh)
    if score.size == 0:
        return []

    threshold = float(np.percentile(score, 100.0 - percentile))
    # A non-trivial absolute floor: avoids picking up flat regions on meshes
    # where even the "top 2%" is essentially zero (e.g. mostly-flat plates).
    threshold = max(threshold, 0.02)
    seat_mask = score > threshold
    if int(seat_mask.sum()) < min_cluster_size:
        return []

    clusters = _cluster_concave_vertices(mesh, seat_mask, min_cluster_size)
    if not clusters:
        return []

    candidates: list[dict] = []
    for cluster_idx in clusters:
        seat = _seat_from_cluster(mesh, cluster_idx)
        if seat is None:
            continue

        r = seat["radius"]
        if r < radius_min or r > radius_max:
            continue

        # Bowl-shape filter: the cluster has to have meaningful depth relative
        # to its rim. Crease-like concavities have depth ≈ 0; real seats have
        # depth ≳ 0.15 × radius.
        if seat["depth"] < min_depth_to_radius * r:
            continue

        # Circularity: real seats are roughly round; elongated grooves are not.
        if seat["circularity_dev"] > max_rim_dev:
            continue

        candidates.append(seat)

    if not candidates:
        return []

    # Drop near-duplicate / overlapping clusters before capping.
    deduped = _spatial_dedupe(candidates, overlap_frac=0.6)

    # Final ranking: prefer deeper, better-supported bowls.
    deduped.sort(key=lambda s: -(s["depth"] * (s["vertex_count"] ** 0.5)))
    return deduped[:max_seats]
