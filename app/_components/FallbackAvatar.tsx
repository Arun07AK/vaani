"use client";

import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Environment, useAnimations, useGLTF } from "@react-three/drei";
import { Group, AnimationAction, LoopOnce } from "three";
import type { SignEntry } from "@/lib/lexicon";
import type { GlossToken } from "@/lib/stores/pipeline";

const LOOPING_CLIPS = new Set(["Idle", "Walking", "Running", "Dance"]);

type CurrentSign = {
  token: GlossToken;
  entry: SignEntry;
} | null;

function PlaceholderAvatar({
  active,
  nmm,
}: {
  active: boolean;
  nmm?: GlossToken["nmm"];
}) {
  const ref = useRef<Group>(null);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * (active ? 1.5 : 0.3);
  });
  const headColor = active ? "#f472b6" : "#7c3aed";
  const bodyColor =
    nmm === "wh" ? "#fbbf24" : nmm === "neg" ? "#ef4444" : "#4338ca";
  return (
    <group ref={ref}>
      <mesh position={[0, 1.5, 0]}>
        <sphereGeometry args={[0.3, 32, 32]} />
        <meshStandardMaterial color={headColor} roughness={0.3} />
      </mesh>
      <mesh position={[0, 0.6, 0]}>
        <capsuleGeometry args={[0.3, 1.4, 4, 16]} />
        <meshStandardMaterial color={bodyColor} roughness={0.5} />
      </mesh>
      <mesh position={[0, -0.5, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.8, 1.2, 32]} />
        <meshStandardMaterial color="#1e1b4b" roughness={0.9} />
      </mesh>
    </group>
  );
}

function RobotAvatar({
  url,
  onReady,
  currentSign,
  crossfadeSec,
}: {
  url: string;
  onReady: (names: string[]) => void;
  currentSign: CurrentSign;
  crossfadeSec: number;
}) {
  const { scene, animations } = useGLTF(url);
  const { actions, names } = useAnimations(animations, scene);
  const prevActionRef = useRef<AnimationAction | null>(null);
  const idleActionRef = useRef<AnimationAction | null>(null);

  useEffect(() => {
    onReady(names);
    const idle = actions["Idle"];
    if (idle) {
      idleActionRef.current = idle;
      idle.reset().play();
      prevActionRef.current = idle;
    }
  }, [actions, names, onReady]);

  useEffect(() => {
    if (!currentSign) {
      const idle = idleActionRef.current;
      const prev = prevActionRef.current;
      if (idle && prev && prev !== idle) {
        prev.fadeOut(crossfadeSec);
        idle.reset().fadeIn(crossfadeSec).play();
        prevActionRef.current = idle;
      }
      return;
    }
    const clipName = currentSign.entry.source;
    const next = actions[clipName] ?? actions["Idle"];
    if (!next) return;

    const isLooping = LOOPING_CLIPS.has(clipName);
    if (!isLooping) {
      next.setLoop(LoopOnce, 1);
      next.clampWhenFinished = true;
    }
    next.timeScale = currentSign.token.nmm === "neg" ? 1.15 : 1.0;

    const prev = prevActionRef.current;
    next.reset().fadeIn(crossfadeSec).play();
    if (prev && prev !== next) prev.fadeOut(crossfadeSec);
    prevActionRef.current = next;
  }, [currentSign, actions, crossfadeSec]);

  return <primitive object={scene} scale={0.55} position={[0, -1.2, 0]} />;
}

/**
 * Shown only when the VRM avatar is missing: the robot GLB, or simple shapes
 * if that is missing too. Loaded on demand, because the GLB, the loaders and
 * the environment map are dead weight for everyone who gets the VRM.
 */
export default function FallbackAvatar({
  glbUrl,
  onReady,
  onNames,
  currentSign,
  active,
  nmm,
  crossfadeSec,
}: {
  glbUrl: string | null;
  onReady: () => void;
  onNames: (names: string[]) => void;
  currentSign: CurrentSign;
  active: boolean;
  nmm?: GlossToken["nmm"];
  crossfadeSec: number;
}) {
  useEffect(() => onReady(), [onReady]);

  return (
    <>
      {glbUrl ? (
        <RobotAvatar
          url={glbUrl}
          onReady={onNames}
          currentSign={currentSign}
          crossfadeSec={crossfadeSec}
        />
      ) : (
        <PlaceholderAvatar active={active} nmm={nmm} />
      )}
      <Environment preset="city" />
    </>
  );
}
