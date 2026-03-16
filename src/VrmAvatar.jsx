import React, { useRef, useEffect, useImperativeHandle, forwardRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, VRMExpressionPresetName } from "@pixiv/three-vrm";

// アニメーションパラメータをスムーズに補間するヘルパー
function lerp(current, target, speed) {
  return current + (target - current) * Math.min(speed, 1);
}

const VrmModel = forwardRef(function VrmModel({ url, isSpeaking, animation }, ref) {
  const vrmRef = useRef(null);
  const { scene, camera } = useThree();

  // アニメーション状態
  const stateRef = useRef({
    blinkTimer: 0,
    blinkNext: 3,
    mouthTimer: 0,
    gestureTimer: 0,
    gestureActive: false,
    // 現在の補間値
    emotionValues: { happy: 0, sad: 0, surprised: 0, angry: 0 },
    headRotX: 0,
    headRotY: 0,
    headRotZ: 0,
    spineRotX: 0,
    spineRotZ: 0,
  });

  useImperativeHandle(ref, () => ({
    getVrm: () => vrmRef.current,
  }));

  useEffect(() => {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));

    loader.load(
      url,
      (gltf) => {
        const vrm = gltf.userData.vrm;
        if (!vrm) return;

        VRMUtils.removeUnnecessaryJoints(gltf.scene);
        VRMUtils.removeUnnecessaryVertices(gltf.scene);

        vrm.scene.rotation.y = Math.PI;
        scene.add(vrm.scene);
        vrmRef.current = vrm;

        // T-pose → 自然な腕下ろしポーズ
        const humanoid = vrm.humanoid;
        if (humanoid) {
          const leftUpperArm = humanoid.getNormalizedBoneNode("leftUpperArm");
          const rightUpperArm = humanoid.getNormalizedBoneNode("rightUpperArm");
          const leftLowerArm = humanoid.getNormalizedBoneNode("leftLowerArm");
          const rightLowerArm = humanoid.getNormalizedBoneNode("rightLowerArm");

          if (leftUpperArm) leftUpperArm.rotation.z = 1.1;   // 腕を下ろす
          if (rightUpperArm) rightUpperArm.rotation.z = -1.1;
          if (leftLowerArm) leftLowerArm.rotation.z = 0.08;  // 軽く曲げる
          if (rightLowerArm) rightLowerArm.rotation.z = -0.08;
        }

        const box = new THREE.Box3().setFromObject(vrm.scene);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());

        // やや上から自然に見下ろす位置
        const midY = center.y;
        camera.position.set(0, midY + 0.4, 2.2);
        camera.lookAt(0, midY - 0.1, 0);
      },
      undefined,
      (error) => console.error("VRM load error:", error)
    );

    return () => {
      if (vrmRef.current) {
        scene.remove(vrmRef.current.scene);
        vrmRef.current = null;
      }
    };
  }, [url, scene, camera]);

  // アニメーションパラメータが変わったらジェスチャータイマーリセット
  useEffect(() => {
    if (animation) {
      stateRef.current.gestureTimer = 0;
      stateRef.current.gestureActive = true;
    }
  }, [animation]);

  useFrame((_, delta) => {
    const vrm = vrmRef.current;
    if (!vrm) return;
    vrm.update(delta);

    const s = stateRef.current;
    const em = vrm.expressionManager;
    const intensity = animation?.intensity ?? 0.5;
    const lerpSpeed = delta * 4;

    // ========== BLINK ==========
    s.blinkTimer += delta;
    if (s.blinkTimer > s.blinkNext) {
      s.blinkTimer = 0;
      s.blinkNext = 2 + Math.random() * 4;
    }
    let blinkVal = 0;
    if (s.blinkTimer < 0.08) blinkVal = s.blinkTimer / 0.08;
    else if (s.blinkTimer < 0.16) blinkVal = 1 - (s.blinkTimer - 0.08) / 0.08;
    em?.setValue(VRMExpressionPresetName.Blink, blinkVal);

    // ========== EMOTION (表情) ==========
    const emotionMap = {
      happy: VRMExpressionPresetName.Happy,
      sad: VRMExpressionPresetName.Sad,
      surprised: VRMExpressionPresetName.Surprised,
      angry: VRMExpressionPresetName.Angry,
    };

    const currentEmotion = animation?.emotion || "neutral";
    for (const [key, preset] of Object.entries(emotionMap)) {
      const target = currentEmotion === key ? intensity : 0;
      s.emotionValues[key] = lerp(s.emotionValues[key], target, lerpSpeed);
      em?.setValue(preset, s.emotionValues[key]);
    }

    // thinking → 目を少し上に + 軽い笑顔
    if (currentEmotion === "thinking") {
      s.emotionValues.happy = lerp(s.emotionValues.happy, 0.15, lerpSpeed);
      em?.setValue(VRMExpressionPresetName.Happy, s.emotionValues.happy);
    }

    // ========== MOUTH (口パク) ==========
    if (isSpeaking) {
      s.mouthTimer += delta;
      const speed = animation?.speak_speed ?? 1.0;
      const mouthOpen =
        0.3 +
        Math.sin(s.mouthTimer * 12 * speed) * 0.25 +
        Math.sin(s.mouthTimer * 7.3 * speed) * 0.15 +
        Math.sin(s.mouthTimer * 3.1 * speed) * 0.1;
      em?.setValue(VRMExpressionPresetName.Aa, Math.max(0, Math.min(1, mouthOpen)));
    } else {
      s.mouthTimer = 0;
      const cur = em?.getValue(VRMExpressionPresetName.Aa) ?? 0;
      em?.setValue(VRMExpressionPresetName.Aa, lerp(cur, 0, lerpSpeed * 2));
    }

    // ========== HEAD GESTURE ==========
    const headNode = vrm.humanoid?.getNormalizedBoneNode("head");
    const gesture = animation?.gesture || "none";
    s.gestureTimer += delta;

    let targetHeadX = 0;
    let targetHeadY = 0;
    let targetHeadZ = 0;

    if (isSpeaking) {
      // 話しながらの軽い動き
      targetHeadX += Math.sin(s.gestureTimer * 1.5) * 0.03 * intensity;
      targetHeadZ += Math.sin(s.gestureTimer * 0.8) * 0.02 * intensity;
    }

    switch (gesture) {
      case "nod": {
        // うなずき（繰り返し）
        const nodCycle = Math.sin(s.gestureTimer * 3) * 0.12 * intensity;
        targetHeadX += nodCycle;
        break;
      }
      case "shake": {
        // 首振り
        const shakeCycle = Math.sin(s.gestureTimer * 4) * 0.1 * intensity;
        targetHeadY += shakeCycle;
        break;
      }
      case "tilt": {
        // 首かしげ
        targetHeadZ += 0.15 * intensity;
        break;
      }
      case "look_up": {
        // 上を見る（考える）
        targetHeadX += -0.1 * intensity;
        break;
      }
      case "look_away": {
        // 視線をそらす
        targetHeadY += 0.12 * intensity;
        targetHeadZ += 0.05 * intensity;
        break;
      }
      default: {
        // idle: 微小な呼吸的動き
        targetHeadX += Math.sin(Date.now() * 0.001) * 0.01;
      }
    }

    if (headNode) {
      s.headRotX = lerp(s.headRotX, targetHeadX, lerpSpeed);
      s.headRotY = lerp(s.headRotY, targetHeadY, lerpSpeed);
      s.headRotZ = lerp(s.headRotZ, targetHeadZ, lerpSpeed);
      headNode.rotation.x = s.headRotX;
      headNode.rotation.y = s.headRotY;
      headNode.rotation.z = s.headRotZ;
    }

    // ========== BODY MOTION ==========
    const spineNode = vrm.humanoid?.getNormalizedBoneNode("spine");
    const bodyMotion = animation?.body_motion || "idle";

    let targetSpineX = 0;
    let targetSpineZ = 0;

    switch (bodyMotion) {
      case "lean_forward":
        targetSpineX = 0.08 * intensity;
        break;
      case "lean_back":
        targetSpineX = -0.06 * intensity;
        break;
      case "shrug":
        targetSpineZ = Math.sin(s.gestureTimer * 2) * 0.04 * intensity;
        break;
      case "bow":
        targetSpineX = 0.2 * intensity;
        break;
      default:
        // idle: 呼吸
        targetSpineX = Math.sin(Date.now() * 0.0008) * 0.005;
    }

    if (spineNode) {
      s.spineRotX = lerp(s.spineRotX, targetSpineX, lerpSpeed * 0.5);
      s.spineRotZ = lerp(s.spineRotZ, targetSpineZ, lerpSpeed * 0.5);
      spineNode.rotation.x = s.spineRotX;
      spineNode.rotation.z = s.spineRotZ;
    }
  });

  return null;
});

function VrmAvatar({ isSpeaking, animation }, ref) {
  return (
    <div style={{
      width: "100%",
      height: "100%",
      overflow: "hidden",
      background: "linear-gradient(180deg, #e8e6de 0%, #d4d0c4 100%)",
    }}>
      <Canvas
        camera={{ fov: 30, near: 0.01, far: 100, position: [0, 1.4, 2.2] }}
        style={{ width: "100%", height: "100%" }}
      >
        <ambientLight intensity={0.8} />
        <directionalLight position={[1, 2, 1]} intensity={1.2} />
        <directionalLight position={[-1, 1, -1]} intensity={0.4} />
        <VrmModel ref={ref} url="/sample.vrm" isSpeaking={isSpeaking} animation={animation} />
        <OrbitControls
          target={[0, 1.0, 0]}
          minDistance={0.3}
          maxDistance={2}
          enablePan={false}
        />
      </Canvas>
    </div>
  );
}

export default forwardRef(VrmAvatar);
