/**
 * Which file holds which side of the space panorama.
 *
 * A CubeTexture takes its six faces in WebGL's own order — +X, -X, +Y, -Y, +Z, -Z — and a
 * panorama assembled in any other order puts the nebula on the wrong side of the sky. The
 * order therefore lives here, away from the rendering code, where a test can pin it.
 */
export const SKYBOX_FACE_FILES = ["px", "nx", "py", "ny", "pz", "nz"] as const;

/** The six face URLs for a panorama directory, in CubeTexture order. */
export function skyboxFaceUrls(dir: string): string[] {
    return SKYBOX_FACE_FILES.map((face) => `${dir}/${face}.jpg`);
}
