import React, { useRef, useEffect, useImperativeHandle, forwardRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, VRMExpressionPresetName } from "@pixiv/three-vrm";
import { GestureController } from "./gestures/GestureController.ts";

function lerp(a, b, t) { return a + (b - a) * Math.min(t, 1); }

const VrmModel = forwardRef(function VrmModel({ url, isSpeaking, animation }, ref) {
  const vrmRef = useRef(null);
  const controllerRef = useRef(null);
  const prevGestureRef = useRef("idle");
  const { scene, camera } = useThree();

  const s = useRef({
    blinkTimer: 0, blinkNext: 3, mouthTimer: 0, gestureTimer: 0,
    emotionValues: { happy: 0, sad: 0, surprised: 0, angry: 0 },
    headRotX: 0, headRotY: 0, headRotZ: 0,
    spineRotX: 0, spineRotZ: 0,
    timer: 0,
  }).current;

  useImperativeHandle(ref, () => ({ getVrm: () => vrmRef.current }));

  useEffect(() => {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    loader.load(url, (gltf) => {
      const vrm = gltf.userData.vrm;
      if (!vrm) return;
      VRMUtils.removeUnnecessaryJoints(gltf.scene);
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
      vrm.scene.rotation.y = Math.PI;
      scene.add(vrm.scene);
      vrmRef.current = vrm;

      // 初期ポーズ
      const h = vrm.humanoid;
      if (h) {
        const la = h.getNormalizedBoneNode("leftUpperArm");
        const ra = h.getNormalizedBoneNode("rightUpperArm");
        if (la) la.rotation.z = 1.1;
        if (ra) ra.rotation.z = -1.1;

        // GestureController 初期化
        controllerRef.current = new GestureController(h);
      }

      const box = new THREE.Box3().setFromObject(vrm.scene);
      const center = box.getCenter(new THREE.Vector3());
      camera.position.set(0, center.y + 0.4, 2.2);
      camera.lookAt(0, center.y - 0.1, 0);
    }, undefined, (e) => console.error("VRM load error:", e));
    return () => { if (vrmRef.current) { scene.remove(vrmRef.current.scene); vrmRef.current = null; } };
  }, [url, scene, camera]);

  useFrame((_, delta) => {
    const vrm = vrmRef.current;
    const gc = controllerRef.current;
    if (!vrm) return;
    vrm.update(delta);
    s.timer += delta;

    const em = vrm.expressionManager;
    const I = animation?.intensity ?? 0.5;
    const ls = delta * 3;

    // ===== ジェスチャー切り替え =====
    const handGesture = animation?.hand_gesture || "idle";
    if (handGesture !== prevGestureRef.current) {
      console.log(`🎭 Gesture switch: ${prevGestureRef.current} → ${handGesture}`, "gc:", !!gc);
      prevGestureRef.current = handGesture;
      gc?.switchGesture(handGesture);
    }

    // ===== GestureController 更新 =====
    if (!gc) {
      console.warn("⚠️ GestureController is null");
    }
    gc?.update(delta, isSpeaking);

    // ===== BLINK =====
    s.blinkTimer += delta;
    if (s.blinkTimer > s.blinkNext) { s.blinkTimer = 0; s.blinkNext = 2 + Math.random() * 4; }
    let bv = 0;
    if (s.blinkTimer < 0.08) bv = s.blinkTimer / 0.08;
    else if (s.blinkTimer < 0.16) bv = 1 - (s.blinkTimer - 0.08) / 0.08;
    em?.setValue(VRMExpressionPresetName.Blink, bv);

    // ===== EMOTION =====
    const emoMap = {
      happy: VRMExpressionPresetName.Happy, sad: VRMExpressionPresetName.Sad,
      surprised: VRMExpressionPresetName.Surprised, angry: VRMExpressionPresetName.Angry,
    };
    const curEmo = animation?.emotion || "neutral";
    for (const [k, p] of Object.entries(emoMap)) {
      const tgt = curEmo === k ? I : 0;
      s.emotionValues[k] = lerp(s.emotionValues[k], tgt, ls);
      em?.setValue(p, s.emotionValues[k]);
    }
    if (curEmo === "thinking") {
      s.emotionValues.happy = lerp(s.emotionValues.happy, 0.15, ls);
      em?.setValue(VRMExpressionPresetName.Happy, s.emotionValues.happy);
    }

    // ===== MOUTH =====
    if (isSpeaking) {
      s.mouthTimer += delta;
      const sp = animation?.speak_speed ?? 1;
      const mo = 0.3 + Math.sin(s.mouthTimer*12*sp)*0.25 + Math.sin(s.mouthTimer*7.3*sp)*0.15 + Math.sin(s.mouthTimer*3.1*sp)*0.1;
      em?.setValue(VRMExpressionPresetName.Aa, Math.max(0, Math.min(1, mo)));
    } else {
      s.mouthTimer = 0;
      em?.setValue(VRMExpressionPresetName.Aa, lerp(em?.getValue(VRMExpressionPresetName.Aa) ?? 0, 0, ls * 2));
    }

    // ===== HEAD =====
    // サーバーの gesture (nod/shake) + GestureController の微動オフセット
    const headNode = vrm.humanoid?.getNormalizedBoneNode("head");
    const gesture = animation?.gesture || "none";
    s.gestureTimer += delta;

    let hx = 0, hy = 0, hz = 0;
    // talking 中の微小揺れ
    if (isSpeaking) {
      hx += Math.sin(s.gestureTimer * 1.5) * 0.03 * I;
      hz += Math.sin(s.gestureTimer * 0.8) * 0.02 * I;
    }
    // サーバー指定の頭ジェスチャー
    switch (gesture) {
      case "nod":      hx += Math.sin(s.gestureTimer * 3) * 0.12 * I; break;
      case "shake":    hy += Math.sin(s.gestureTimer * 4) * 0.1 * I; break;
      case "tilt":     hz += 0.15 * I; break;
      case "look_up":  hx += -0.1 * I; break;
      case "look_away": hy += 0.12 * I; hz += 0.05 * I; break;
      default: hx += Math.sin(s.timer * 0.5) * 0.008;
    }

    // GestureController からの頭オフセットを加算
    if (gc) {
      const ho = gc.getHeadOffset();
      hx += ho.x;
      hy += ho.y;
      hz += ho.z;
    }

    if (headNode) {
      s.headRotX = lerp(s.headRotX, hx, ls);
      s.headRotY = lerp(s.headRotY, hy, ls);
      s.headRotZ = lerp(s.headRotZ, hz, ls);
      headNode.rotation.x = s.headRotX;
      headNode.rotation.y = s.headRotY;
      headNode.rotation.z = s.headRotZ;
    }

    // ===== SPINE =====
    const spineNode = vrm.humanoid?.getNormalizedBoneNode("spine");
    let sx = 0, sz = 0;
    switch (animation?.body_motion || "idle") {
      case "lean_forward": sx += 0.08 * I; break;
      case "lean_back":    sx += -0.06 * I; break;
      case "shrug":        sz = Math.sin(s.gestureTimer * 2) * 0.04 * I; break;
      case "bow":          sx += 0.2 * I; break;
      default:             sx += Math.sin(s.timer * 0.8) * 0.005;
    }

    // GestureController からの脊椎オフセットを加算
    if (gc) {
      const so = gc.getSpineOffset();
      sx += so.x;
      sz += so.z;
    }

    if (spineNode) {
      s.spineRotX = lerp(s.spineRotX, sx, ls * 0.5);
      s.spineRotZ = lerp(s.spineRotZ, sz, ls * 0.5);
      spineNode.rotation.x = s.spineRotX;
      spineNode.rotation.z = s.spineRotZ;
    }

    // ===== HIPS =====
    const hips = vrm.humanoid?.getNormalizedBoneNode("hips");
    if (hips) {
      const smul = isSpeaking ? 1.2 : 0.4;
      let hipY = Math.sin(s.timer * 0.5) * 0.008 * smul;
      let hipZ = Math.sin(s.timer * 0.3) * 0.004;

      if (gc) {
        const ho = gc.getHipsOffset();
        hipY += ho.y;
        hipZ += ho.z;
      }

      hips.rotation.y = hipY;
      hips.rotation.z = hipZ;
    }

    // 腕・肩・指は GestureController が直接適用済み
  });

  return null;
});

function VrmAvatar({ isSpeaking, animation }, ref) {
  return (
    <div style={{ width: "100%", height: "100%", overflow: "hidden",
      background: "linear-gradient(180deg, #e8e6de 0%, #d4d0c4 100%)" }}>
      <Canvas camera={{ fov: 30, near: 0.01, far: 100, position: [0, 1.4, 2.2] }}
        style={{ width: "100%", height: "100%" }}>
        <ambientLight intensity={0.8} />
        <directionalLight position={[1, 2, 1]} intensity={1.2} />
        <directionalLight position={[-1, 1, -1]} intensity={0.4} />
        <VrmModel ref={ref} url="/sample.vrm" isSpeaking={isSpeaking} animation={animation} />
        <OrbitControls target={[0, 1.0, 0]} minDistance={0.3} maxDistance={2} enablePan={false} />
      </Canvas>
    </div>
  );
}

export default forwardRef(VrmAvatar);
