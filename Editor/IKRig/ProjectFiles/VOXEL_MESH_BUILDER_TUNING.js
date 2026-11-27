// VOXEL_MESH_BUILDER_TUNING.js
// Tuning parameters for voxel loading performance
// Adjust these if Tier 1 optimization doesn't meet 30-40 second target

export const VoxelTuning = {
    // Island terrain scale
    // Default: 15 (after optimization), Original: 17
    // Aggressive: 12 = tiny island but loads in <100ms generation
    ISLAND_RADIUS: 15,
    
    // Satellite islands count
    // Default: 4 (after optimization), Original: 6
    // Aggressive: 2 = bare minimum (loads in ~50ms)
    NUM_SATELLITES: 4,
    
    // Edge subdivision detail for beveled corners
    // Current: 1 (single smooth pass, no subdivision)
    // Aggressive: 0 (sharp edges, 50-70% walkVoxelList speedup but looks blocky)
    BEVEL_DETAIL: 1,
    
    // SDF projection iterations
    // Current: 8 (after optimization), Original: 12
    // More aggressive: 6 = 50% faster but slightly less smooth curves
    SDF_MAX_ITERATIONS: 8,
    
    // SDF cache precision (affects hit rate)
    // Current: 100 (after optimization), Original: 1000
    // More aggressive: 50 = higher hit rate but coarser cache
    SDF_CACHE_PRECISION: 100,
    
    // Normal averaging pass threshold
    // Current: 88 degrees (cos threshold), Original: same
    // Can increase to 85 degrees for fewer smooth-join groups
    NORMAL_SMOOTH_THRESHOLD_DEG: 88,
};

// Recommended profiles:

export const TuningProfiles = {
    // Balance: Visible optimization with high quality
    // Expected load time: ~400-500ms
    BALANCED: {
        islandRadius: 15,
        numSatellites: 4,
        bevelDetail: 1,
        sdfIterations: 8,
    },
    
    // Aggressive: Maximum speed, some visual trade-offs
    // Expected load time: ~150-200ms
    // Trade-off: Smaller island, fewer satellite details
    AGGRESSIVE: {
        islandRadius: 12,
        numSatellites: 2,
        bevelDetail: 1,
        sdfIterations: 6,
    },
    
    // Ultra: Minimum possible load time
    // Expected load time: ~50-100ms
    // Trade-off: Blocky edges, tiny island, minimal detail
    ULTRA: {
        islandRadius: 10,
        numSatellites: 1,
        bevelDetail: 0,  // Sharp edges
        sdfIterations: 4,
    }
};

// Usage in game_js.js:
// const tuning = TuningProfiles.BALANCED;
// const archipelagoData = voxelMeshBuilder.generateArchipelagoVoxelData({
//     seed: 73310,
//     R: tuning.islandRadius
// });
