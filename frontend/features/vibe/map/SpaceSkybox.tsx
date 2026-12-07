"use client";

import { useEffect, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { skyboxFaceUrls } from "./skyboxFaces";

/**
 * A real sky behind the map: six photographic faces of deep space, set as the scene's
 * background so they are drawn behind everything and at no distance (no geometry, no depth
 * fight, and the camera can never fly past them).
 *
 * It stays dim on purpose. The map's stars are the data, and a full-brightness panorama
 * would drown them. The CSS `.vibe-sky` gradient still sits under the transparent canvas,
 * so a missing or slow face leaves a night sky either way.
 *
 * The faces in `public/skybox/nebula` come from "Space Skyboxes" by StumpyStrust
 * (opengameart.org/content/space-skyboxes-0), released CC0: no attribution is required, and
 * they are re-encoded here as JPEG at 2048². They are stored already in the order above —
 * the pack's own file names are not that order, and two of its pictures needed a quarter
 * turn, so the arrangement was measured from the pictures' touching edges rather than
 * assumed.
 *
 * The sky is not the pack's blue as it came: its nebula crosses from blue into red across
 * the sky. Only the blue-dominant pixels were recoloured, so the stars keep their own colour
 * and the black keeps its black, and the crossover follows direction rather than the picture
 * — which is why the colour keeps changing smoothly across the seams between faces.
 */

/** three.js wants +X, -X, +Y, -Y, +Z, -Z in that order. */
export interface SpaceSkyboxProps {
    /** Directory under `public/` that holds `px.jpg` … `nz.jpg`. */
    dir?: string;
    /** Brightness of the panorama once it has faded in; 1 is the picture as authored. */
    intensity?: number;
    /** Seconds to fade in after the faces load. */
    fadeSeconds?: number;
    /**
     * Degrees the sky is turned about each axis. Turning the backdrop keeps the map's own
     * orientation: the songs stay where they are and only the sky moves under them.
     */
    pitchDeg?: number;
    yawDeg?: number;
    rollDeg?: number;
}

export function SpaceSkybox({
    dir = "/skybox/nebula",
    intensity = 0.55,
    fadeSeconds = 1.6,
    pitchDeg = 0,
    yawDeg = 0,
    rollDeg = 0,
}: SpaceSkyboxProps) {
    const scene = useThree((state) => state.scene);
    // three's scene is mutable by nature; going through a ref keeps that behind the same
    // escape hatch the map's other objects use instead of mutating a value taken from a hook.
    const sky = useRef<THREE.Scene>(scene);
    const [faces, setFaces] = useState<THREE.CubeTexture | null>(null);
    // Starts dark so the first frames are the CSS sky rather than a hard cut.
    const shown = useRef(0);

    useEffect(() => {
        sky.current = scene;
    }, [scene]);

    useEffect(() => {
        let live = true;
        const loader = new THREE.CubeTextureLoader();
        const urls = skyboxFaceUrls(dir);

        loader.load(
            urls,
            (texture) => {
                // Photographic faces are authored in sRGB; without this the nebula reads washed out.
                texture.colorSpace = THREE.SRGBColorSpace;
                if (live) setFaces(texture);
                else texture.dispose();
            },
            undefined,
            // A missing face is not worth failing the map over: the gradient behind it is the fallback.
            () => undefined,
        );

        return () => {
            live = false;
        };
    }, [dir]);

    useEffect(() => {
        if (!faces) return;
        const scene = sky.current;
        const previous = scene.background;
        scene.background = faces;
        scene.backgroundIntensity = 0;
        return () => {
            // Another screen may have taken the background over while this unmounted.
            if (scene.background === faces) scene.background = previous;
            faces.dispose();
        };
    }, [faces]);

    // The backdrop's orientation is its own effect, so turning the sky never reloads a face.
    useEffect(() => {
        const scene = sky.current;
        const previous = scene.backgroundRotation.clone();
        scene.backgroundRotation.set(
            THREE.MathUtils.degToRad(pitchDeg),
            THREE.MathUtils.degToRad(yawDeg),
            THREE.MathUtils.degToRad(rollDeg),
        );
        return () => {
            scene.backgroundRotation.copy(previous);
        };
    }, [pitchDeg, yawDeg, rollDeg]);

    useFrame((_, delta) => {
        if (!faces) return;
        const step = delta / Math.max(fadeSeconds, 0.001);
        shown.current = THREE.MathUtils.clamp(shown.current + step, 0, 1);
        sky.current.backgroundIntensity = shown.current * intensity;
    });

    return null;
}
