"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

/**
 * Shooting stars over the map.
 *
 * A comet is two additive line segments plus a soft glow at its head: a short bright core,
 * a long tail that fades to nothing, and a billboard that makes the head read as light rather
 * than as the end of a line. They live outside the track cloud, so they never touch the data.
 *
 * One crosses every second or two, and no two are alike — a big slow one with a wide halo, a
 * thin fast one that is gone before you look. Variety is the point: a sky whose shooting stars
 * all looked the same would read as a loop.
 */

const SLOTS = 18;
/** Head, core end, core end again, tail end: two segments per comet. */
const VERTICES_PER_COMET = 4;
const SKY_RADIUS = 300;
const CORE_LENGTH = [35, 130] as const;
const TAIL_LENGTH = [160, 520] as const;
const SPEED = [45, 190] as const;
const LIFE = [1.2, 3.2] as const;
const NEXT_COMET_S = [0.8, 2.4] as const;
/** Diameter of the head's glow, in world units: the comet's own size. */
const GLOW_SIZE = [13, 44] as const;

const COLORS = ["#dce9ff", "#eef4ff", "#ffe9c9", "#cfe0ff"];

/** A soft round falloff, made once: without a map a point is a hard square, not a glow. */
function glowTexture() {
    const size = 64;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (ctx) {
        const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
        g.addColorStop(0, "rgba(255,255,255,1)");
        g.addColorStop(0.25, "rgba(255,255,255,0.5)");
        g.addColorStop(0.6, "rgba(255,255,255,0.12)");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, size, size);
    }
    return new THREE.CanvasTexture(canvas);
}

interface Streak {
    alive: boolean;
    age: number;
    life: number;
    origin: THREE.Vector3;
    velocity: THREE.Vector3;
    core: number;
    tail: number;
    glow: number;
    color: THREE.Color;
}

const randomBetween = ([min, max]: readonly [number, number]) => min + Math.random() * (max - min);

/** A direction on the sphere: uniform, so comets do not bunch at the poles. */
function randomDirection(target: THREE.Vector3) {
    const z = Math.random() * 2 - 1;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    return target.set(Math.cos(a) * r, z, Math.sin(a) * r);
}

const scratchDir = new THREE.Vector3();
const scratchHead = new THREE.Vector3();
const scratchView = new THREE.Vector3();
const scratchSpread = new THREE.Vector3();

/** A course tangential to the sky shell, so a comet crosses the view instead of rushing at it. */
function randomCourse(origin: THREE.Vector3, target: THREE.Vector3) {
    randomDirection(scratchDir);
    target.copy(scratchDir).addScaledVector(origin, -scratchDir.dot(origin));
    if (target.lengthSq() < 0.5) target.set(1, 0, 0);
    return target.normalize().multiplyScalar(randomBetween(SPEED));
}

export function Comets({ enabled = true }: { enabled?: boolean }) {
    const streaks = useRef<Streak[]>(
        Array.from({ length: SLOTS }, () => ({
            alive: false,
            age: 0,
            life: 1,
            origin: new THREE.Vector3(),
            velocity: new THREE.Vector3(),
            core: 1,
            tail: 1,
            glow: 1,
            color: new THREE.Color("#ffffff"),
        })),
    );
    const nextComet = useRef(0.8);

    const buffers = useMemo(() => {
        const positions = new Float32Array(SLOTS * VERTICES_PER_COMET * 3);
        const colors = new Float32Array(SLOTS * VERTICES_PER_COMET * 3);
        const geometry = new THREE.BufferGeometry();
        const positionAttribute = new THREE.BufferAttribute(positions, 3);
        const colorAttribute = new THREE.BufferAttribute(colors, 3);
        positionAttribute.setUsage(THREE.DynamicDrawUsage);
        colorAttribute.setUsage(THREE.DynamicDrawUsage);
        geometry.setAttribute("position", positionAttribute);
        geometry.setAttribute("color", colorAttribute);

        const glowPositions = new Float32Array(SLOTS * 3);
        const glowColors = new Float32Array(SLOTS * 3);
        const glowSizes = new Float32Array(SLOTS);
        const glowGeometry = new THREE.BufferGeometry();
        const glowPositionAttribute = new THREE.BufferAttribute(glowPositions, 3);
        const glowColorAttribute = new THREE.BufferAttribute(glowColors, 3);
        const glowSizeAttribute = new THREE.BufferAttribute(glowSizes, 1);
        glowPositionAttribute.setUsage(THREE.DynamicDrawUsage);
        glowColorAttribute.setUsage(THREE.DynamicDrawUsage);
        glowSizeAttribute.setUsage(THREE.DynamicDrawUsage);
        glowGeometry.setAttribute("position", glowPositionAttribute);
        glowGeometry.setAttribute("aColor", glowColorAttribute);
        glowGeometry.setAttribute("aSize", glowSizeAttribute);

        return {
            geometry,
            positionAttribute,
            colorAttribute,
            glowGeometry,
            glowPositionAttribute,
            glowColorAttribute,
            glowSizeAttribute,
        };
    }, []);

    const texture = useMemo(() => (typeof document === "undefined" ? null : glowTexture()), []);
    useEffect(() => () => texture?.dispose(), [texture]);

    // Per-vertex size, so each comet's halo is its own; a single material size would make
    // every shooting star the same size.
    const glowMaterial = useMemo(
        () =>
            new THREE.ShaderMaterial({
                uniforms: {
                    uMap: { value: texture },
                    uScale: { value: 420 },
                },
                vertexShader: /* glsl */ `
                    attribute vec3 aColor;
                    attribute float aSize;
                    uniform float uScale;
                    varying vec3 vColor;
                    varying float vFade;
                    void main() {
                        vColor = aColor;
                        vFade = aSize > 0.0 ? 1.0 : 0.0;
                        vec4 view = modelViewMatrix * vec4(position, 1.0);
                        gl_PointSize = aSize * uScale / max(1.0, -view.z);
                        gl_Position = projectionMatrix * view;
                    }
                `,
                fragmentShader: /* glsl */ `
                    uniform sampler2D uMap;
                    varying vec3 vColor;
                    varying float vFade;
                    void main() {
                        if (vFade < 0.5) discard;
                        float a = texture2D(uMap, gl_PointCoord).a;
                        gl_FragColor = vec4(vColor, a);
                    }
                `,
                transparent: true,
                depthWrite: false,
                depthTest: false,
                blending: THREE.AdditiveBlending,
            }),
        [texture],
    );
    useEffect(() => () => glowMaterial.dispose(), [glowMaterial]);

    useEffect(
        () => () => {
            buffers.geometry.dispose();
            buffers.glowGeometry.dispose();
        },
        [buffers],
    );

    // The attributes are written every frame; three's buffers are mutable by nature, so they
    // go through a ref like the map's other scene objects do.
    const buf = useRef(buffers);
    useEffect(() => {
        buf.current = buffers;
    }, [buffers]);

    /**
     * Put a streak on a fresh course with its own size, speed and colour.
     *
     * It starts inside the camera's own view: the sky is a whole sphere and the view sees a
     * narrow cone of it, so a comet placed anywhere on the sphere would almost never be seen.
     */
    const launch = (streak: Streak, view: THREE.Vector3) => {
        scratchSpread
            .set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1)
            .normalize()
            .multiplyScalar(0.5);
        streak.origin.copy(view).add(scratchSpread).normalize().multiplyScalar(SKY_RADIUS);
        randomCourse(streak.origin, streak.velocity);
        streak.core = randomBetween(CORE_LENGTH);
        streak.tail = randomBetween(TAIL_LENGTH);
        streak.glow = randomBetween(GLOW_SIZE);
        streak.life = randomBetween(LIFE);
        streak.age = 0;
        streak.alive = true;
        streak.color.set(COLORS[Math.floor(Math.random() * COLORS.length)]);
    };

    useFrame((state, delta) => {
        const b = buf.current;
        const positions = b.positionAttribute.array as Float32Array;
        const colors = b.colorAttribute.array as Float32Array;
        const glowPositions = b.glowPositionAttribute.array as Float32Array;
        const glowColors = b.glowColorAttribute.array as Float32Array;
        const glowSizes = b.glowSizeAttribute.array as Float32Array;

        const clear = (index: number) => {
            const base = index * VERTICES_PER_COMET * 3;
            for (let v = 0; v < VERTICES_PER_COMET * 3; v++) {
                positions[base + v] = 0;
                colors[base + v] = 0;
            }
            glowPositions[index * 3] = 0;
            glowPositions[index * 3 + 1] = 0;
            glowPositions[index * 3 + 2] = 0;
            glowColors[index * 3] = 0;
            glowColors[index * 3 + 1] = 0;
            glowColors[index * 3 + 2] = 0;
            glowSizes[index] = 0;
        };

        if (!enabled) {
            positions.fill(0);
            colors.fill(0);
            glowPositions.fill(0);
            glowColors.fill(0);
            glowSizes.fill(0);
            b.positionAttribute.needsUpdate = true;
            b.colorAttribute.needsUpdate = true;
            b.glowPositionAttribute.needsUpdate = true;
            b.glowColorAttribute.needsUpdate = true;
            b.glowSizeAttribute.needsUpdate = true;
            return;
        }

        const now = state.clock.elapsedTime;
        state.camera.getWorldDirection(scratchView);

        // A lone comet every second or two, always a different one.
        if (now >= nextComet.current) {
            const free = streaks.current.find((s) => !s.alive);
            if (free) launch(free, scratchView);
            nextComet.current = now + randomBetween(NEXT_COMET_S);
        }

        for (let i = 0; i < SLOTS; i++) {
            const streak = streaks.current[i];
            const base = i * VERTICES_PER_COMET * 3;

            if (!streak.alive) {
                clear(i);
                continue;
            }

            streak.age += delta;
            if (streak.age >= streak.life) {
                streak.alive = false;
                clear(i);
                continue;
            }

            // Fade in and out over the life, so nothing snaps on or off.
            const fade = Math.sin((Math.PI * streak.age) / streak.life);
            const dir = scratchDir.copy(streak.velocity).normalize();
            const head = scratchHead.copy(streak.origin).addScaledVector(streak.velocity, streak.age);

            const coreX = head.x - dir.x * streak.core;
            const coreY = head.y - dir.y * streak.core;
            const coreZ = head.z - dir.z * streak.core;
            const tailX = head.x - dir.x * streak.tail;
            const tailY = head.y - dir.y * streak.tail;
            const tailZ = head.z - dir.z * streak.tail;

            positions[base] = head.x;
            positions[base + 1] = head.y;
            positions[base + 2] = head.z;
            positions[base + 3] = coreX;
            positions[base + 4] = coreY;
            positions[base + 5] = coreZ;
            positions[base + 6] = coreX;
            positions[base + 7] = coreY;
            positions[base + 8] = coreZ;
            positions[base + 9] = tailX;
            positions[base + 10] = tailY;
            positions[base + 11] = tailZ;

            const { r, g, b: blue } = streak.color;
            colors[base] = Math.min(1, r * fade * 1.6);
            colors[base + 1] = Math.min(1, g * fade * 1.6);
            colors[base + 2] = Math.min(1, blue * fade * 1.6);
            colors[base + 3] = r * fade * 0.8;
            colors[base + 4] = g * fade * 0.8;
            colors[base + 5] = blue * fade * 0.8;
            colors[base + 6] = r * fade * 0.4;
            colors[base + 7] = g * fade * 0.4;
            colors[base + 8] = blue * fade * 0.4;
            colors[base + 9] = 0;
            colors[base + 10] = 0;
            colors[base + 11] = 0;

            glowPositions[i * 3] = head.x;
            glowPositions[i * 3 + 1] = head.y;
            glowPositions[i * 3 + 2] = head.z;
            glowColors[i * 3] = r * fade;
            glowColors[i * 3 + 1] = g * fade;
            glowColors[i * 3 + 2] = blue * fade;
            glowSizes[i] = streak.glow * fade;
        }

        b.positionAttribute.needsUpdate = true;
        b.colorAttribute.needsUpdate = true;
        b.glowPositionAttribute.needsUpdate = true;
        b.glowColorAttribute.needsUpdate = true;
        b.glowSizeAttribute.needsUpdate = true;
    });

    return (
        <>
            <lineSegments geometry={buffers.geometry} renderOrder={1} frustumCulled={false}>
                <lineBasicMaterial
                    vertexColors
                    transparent
                    opacity={0.95}
                    depthWrite={false}
                    depthTest={false}
                    blending={THREE.AdditiveBlending}
                    toneMapped={false}
                />
            </lineSegments>
            <points geometry={buffers.glowGeometry} material={glowMaterial} renderOrder={2} frustumCulled={false} />
        </>
    );
}
