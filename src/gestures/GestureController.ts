/**
 * GestureController — VRM会話ジェスチャーシステム
 *
 * 5種類のジェスチャー + idle を quaternion slerp で滑らかに遷移。
 * 各ジェスチャーは「ベースポーズ + 有機的な微動作」で構成。
 */

import * as THREE from "three";
import type { VRMHumanoid } from "@pixiv/three-vrm";

// ================================================================
// Utility
// ================================================================

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.min(t, 1);
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * ゆっくり変化するノイズ。
 * sin 波を 3 つ重ねて、完全な周期感を消す。
 */
class DriftNoise {
  private o: number;
  private f1: number;
  private f2: number;
  private f3: number;

  constructor() {
    this.o = Math.random() * 100;
    this.f1 = 0.6 + Math.random() * 0.4;
    this.f2 = 1.1 + Math.random() * 0.5;
    this.f3 = 0.25 + Math.random() * 0.25;
  }

  /** [-amp, +amp] の範囲で値を返す */
  get(time: number, amp: number = 1): number {
    const t = time + this.o;
    return (
      Math.sin(t * this.f1) * 0.5 +
      Math.sin(t * this.f2) * 0.3 +
      Math.sin(t * this.f3) * 0.2
    ) * amp;
  }
}

// ================================================================
// Types
// ================================================================

interface Vec3 { x: number; y: number; z: number }

interface FingerCurls {
  thumb: number;
  index: number;
  middle: number;
  ring: number;
  little: number;
}

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

// ================================================================
// Gesture 基底クラス
// ================================================================

abstract class BaseGesture {
  abstract readonly name: string;
  protected time = 0;
  private _noises = new Map<string, DriftNoise>();

  /** キー付き DriftNoise を取得（自動生成） */
  protected n(key: string): DriftNoise {
    if (!this._noises.has(key)) this._noises.set(key, new DriftNoise());
    return this._noises.get(key)!;
  }

  enter(): void { this.time = 0; }
  exit(): void {}

  update(dt: number, _talking: boolean): void {
    this.time += dt;
  }

  /** 腕・肩・手首のターゲット角度 */
  abstract getArmTargets(talking: boolean): Record<string, Vec3>;
  /** 頭への加算オフセット */
  abstract getHeadOffset(): Vec3;
  /** 脊椎への加算オフセット */
  abstract getSpineOffset(): Vec3;
  /** 腰への加算オフセット */
  abstract getHipsOffset(): Vec3;
  /** 指の曲げ値 (負=握る) */
  abstract getFingers(side: "left" | "right"): FingerCurls;
}

// ================================================================
// ① ThinkingGesture 🤔
// 右手→顎、左手→肘を支える、前傾、頭下げ
// 2〜4秒ごとに頭を左右に小さく傾ける
// ================================================================

class ThinkingGesture extends BaseGesture {
  readonly name = "thinking";
  private tiltTarget = 0;
  private tiltCurrent = 0;
  private tiltTimer = 0;
  private tiltInterval = 3;

  enter() {
    super.enter();
    this.tiltTarget = 0;
    this.tiltCurrent = 0;
    this.tiltTimer = 0;
    this.tiltInterval = 2 + Math.random() * 2;
  }

  update(dt: number, talking: boolean) {
    super.update(dt, talking);
    this.tiltTimer += dt;
    if (this.tiltTimer > this.tiltInterval) {
      this.tiltTimer = 0;
      this.tiltInterval = 2 + Math.random() * 2;
      this.tiltTarget = (Math.random() - 0.5) * 0.12; // ±3〜6度
    }
    this.tiltCurrent = lerp(this.tiltCurrent, this.tiltTarget, dt * 1.5);
  }

  getArmTargets(): Record<string, Vec3> {
    const t = this.time;

    return {
      // 右腕: 親指を顎へ
      rightShoulder: {
        x: 0,
        y: 0,
        z: -0.05,
      },

      // 上腕: z=-1.0で体に近く、xで前方へ上げ、yで内旋させて中央へ
      rightUpperArm: {
        x: 0.85 + this.n("ruX").get(t, 0.01),
        y: 0.45,
        z: -1.0,
      },

      // 肘を深く曲げて手を顎まで
      rightLowerArm: {
        x: 0.0,
        y: 1.65 + this.n("rlY").get(t, 0.015),
        z: -0.3,
      },

      // 手首を返して親指が顎の下に来るように
      rightHand: {
        x: -0.7 + this.n("rhX").get(t, 0.01),
        y: -0.6,
        z: 0.15,
      },

      // 左手: ニュートラル
      leftShoulder: { x: 0, y: 0, z: 0 },
      leftUpperArm: { x: 0, y: 0, z: 1.35 + this.n("luZ").get(t, 0.005) },
      leftLowerArm: { x: 0, y: 0, z: 0.08 },
      leftHand: { x: 0, y: 0, z: 0 },
    };
  }

  getHeadOffset(): Vec3 {
    const t = this.time;
    return {
      x: 0.08 + this.n("hx").get(t, 0.01),
      y: this.n("hy").get(t, 0.015),
      z: this.tiltCurrent + this.n("hz").get(t, 0.008),
    };
  }

  getSpineOffset(): Vec3 {
    return { x: 0.06 + this.n("breath").get(this.time, 0.003), y: 0, z: 0 };
  }

  getHipsOffset(): Vec3 {
    return { x: 0, y: this.n("hipY").get(this.time, 0.005), z: 0 };
  }

  getFingers(side: "left" | "right"): FingerCurls {
    if (side === "right") {
      return {
        thumb: 0.15,       // 親指だけ伸ばして顎に当てる
        index: -0.7,       // 人差し指は畳む
        middle: -0.85,
        ring: -0.95,
        little: -1.0,
      };
    }

    // 左手: ニュートラル
    return {
      thumb: -0.15,
      index: -0.25,
      middle: -0.3,
      ring: -0.35,
      little: -0.4,
    };
  }
}

// ================================================================
// ② ExplainOneHandGesture 🗣
// 右手を前に出して説明、talking 中のみ動き有効
// 非 talking 時はゆっくり idle へ
// ================================================================

class ExplainOneHandGesture extends BaseGesture {
  readonly name = "explain_one";
  private idleBlend = 0;

  update(dt: number, talking: boolean) {
    super.update(dt, talking);
    this.idleBlend = lerp(this.idleBlend, talking ? 0 : 1, dt * 1.5);
  }

  getArmTargets(talking: boolean): Record<string, Vec3> {
    const t = this.time;
    const a = 1 - this.idleBlend; // active weight

    // 1〜2秒周期の上下揺れ
    const wave = this.n("wave").get(t * 1.8, 0.06) * a;
    const wrist = this.n("wrist").get(t * 1.3, 0.04) * a;

    return {
      rightShoulder: { x: 0, y: 0, z: -0.02 * a + this.n("rsZ").get(t, 0.005) * a },
      rightUpperArm: {
        x: lerp(0, 0.3 + wave, a),
        y: lerp(0, -0.1, a),
        z: lerp(-1.1, -0.85 + this.n("ruZ").get(t, 0.02) * a, a),
      },
      rightLowerArm: {
        x: 0,
        y: lerp(0, 0.6 + wave * 0.5, a),
        z: lerp(-0.08, -0.05, a),
      },
      rightHand: { x: wrist, y: 0, z: 0 },
      leftShoulder: { x: 0, y: 0, z: 0.01 },
      leftUpperArm: {
        x: 0.03 + this.n("luX").get(t, 0.005),
        y: 0,
        z: 1.05 + this.n("luZ").get(t, 0.01),
      },
      leftLowerArm: { x: 0, y: -0.05, z: 0.08 },
      leftHand: { x: 0, y: 0, z: 0 },
    };
  }

  getHeadOffset(): Vec3 {
    const t = this.time;
    const a = 1 - this.idleBlend;
    return {
      x: this.n("hx").get(t, 0.01) * a,
      y: this.n("hy").get(t, 0.008) * a,
      z: this.n("hz").get(t, 0.005) * a,
    };
  }

  getSpineOffset(): Vec3 {
    const a = 1 - this.idleBlend;
    return { x: 0.02 * a + this.n("breath").get(this.time, 0.003), y: 0, z: 0 };
  }

  getHipsOffset(): Vec3 { return ZERO; }

  getFingers(side: "left" | "right"): FingerCurls {
    const a = 1 - this.idleBlend;
    if (side === "right") {
      // 開いた手 ← idle のリラックスとブレンド
      return {
        thumb:  lerp(-0.15, -0.05, a),
        index:  lerp(-0.25, -0.05, a),
        middle: lerp(-0.3,  -0.05, a),
        ring:   lerp(-0.35, -0.08, a),
        little: lerp(-0.4,  -0.1,  a),
      };
    }
    return { thumb: -0.15, index: -0.25, middle: -0.3, ring: -0.35, little: -0.4 };
  }
}

// ================================================================
// ③ ExplainBothHandsGesture 🙌
// 両手を胸の前で開閉、左右に微妙なタイミング差
// ================================================================

class ExplainBothHandsGesture extends BaseGesture {
  readonly name = "explain_both";
  private idleBlend = 0;

  update(dt: number, talking: boolean) {
    super.update(dt, talking);
    this.idleBlend = lerp(this.idleBlend, talking ? 0 : 1, dt * 1.5);
  }

  getArmTargets(): Record<string, Vec3> {
    const t = this.time;
    const a = 1 - this.idleBlend;

    // 1.5〜2.5秒周期、左右非同期の開閉
    const openR = this.n("openR").get(t * 1.2, 0.1) * a;
    const openL = this.n("openL").get(t * 1.0, 0.1) * a;
    const liftR = this.n("liftR").get(t * 0.8, 0.04) * a;
    const liftL = this.n("liftL").get(t * 0.7, 0.04) * a;

    return {
      rightShoulder: { x: 0, y: 0, z: -0.02 * a - openR * 0.01 },
      rightUpperArm: {
        x: lerp(0, 0.25 + liftR, a),
        y: lerp(0, -0.15, a),
        z: lerp(-1.1, -0.75 - openR * 0.5, a),
      },
      rightLowerArm: {
        x: 0,
        y: lerp(0, 0.7 - openR * 0.3, a),
        z: lerp(-0.08, -0.05, a),
      },
      rightHand: { x: this.n("rhX").get(t, 0.03) * a, y: 0, z: 0 },

      leftShoulder: { x: 0, y: 0, z: 0.02 * a + openL * 0.008 },
      leftUpperArm: {
        x: lerp(0, 0.23 + liftL * 0.8, a),
        y: lerp(0, 0.12, a),
        z: lerp(1.1, 0.78 + openL * 0.45, a),
      },
      leftLowerArm: {
        x: 0,
        y: lerp(0, -0.65 - openL * 0.25, a),
        z: lerp(0.08, 0.05, a),
      },
      leftHand: { x: this.n("lhX").get(t, 0.03) * a, y: 0, z: 0 },
    };
  }

  getHeadOffset(): Vec3 {
    const t = this.time;
    const a = 1 - this.idleBlend;
    return {
      x: this.n("hx").get(t, 0.008) * a,
      y: this.n("hy").get(t, 0.01) * a,
      z: this.n("hz").get(t, 0.005) * a,
    };
  }

  getSpineOffset(): Vec3 {
    const a = 1 - this.idleBlend;
    return { x: 0.03 * a + this.n("breath").get(this.time, 0.003), y: 0, z: 0 };
  }

  getHipsOffset(): Vec3 { return ZERO; }

  getFingers(side: "left" | "right"): FingerCurls {
    const a = 1 - this.idleBlend;
    return {
      thumb:  lerp(-0.15, -0.05, a),
      index:  lerp(-0.25, -0.05, a),
      middle: lerp(-0.3,  -0.05, a),
      ring:   lerp(-0.35, -0.08, a),
      little: lerp(-0.4,  -0.1,  a),
    };
  }
}

// ================================================================
// ④ FingerGunEmphasisGesture 🔫
// ピストルポーズ + triggerFingerGun() で突き出しアニメーション
//
// タイミング:
//   0 〜 0.18s  — 腕を前へ突き出す
//   0.18〜 0.30s — ホールド＋リコイル
//   0.30〜 0.65s — 元のポーズへ戻る
// ================================================================

class FingerGunEmphasisGesture extends BaseGesture {
  readonly name = "emphasize";

  private triggerClock = -1;
  private triggerLen = 0.65;

  // 自動トリガー用
  private autoTriggerTimer = 0;
  private autoTriggerInterval = 3;

  enter() {
    super.enter();
    this.triggerClock = -1;
    this.autoTriggerTimer = 0;
    this.autoTriggerInterval = 2 + Math.random() * 2;
    // 入場時に一発
    this.trigger();
  }

  trigger(): void {
    this.triggerClock = 0;
  }

  update(dt: number, talking: boolean) {
    super.update(dt, talking);

    // トリガーアニメーション進行
    if (this.triggerClock >= 0) {
      this.triggerClock += dt;
      if (this.triggerClock > this.triggerLen) this.triggerClock = -1;
    }

    // talking 中は周期的に自動トリガー
    if (talking) {
      this.autoTriggerTimer += dt;
      if (this.autoTriggerTimer > this.autoTriggerInterval) {
        this.autoTriggerTimer = 0;
        this.autoTriggerInterval = 2.5 + Math.random() * 2;
        this.trigger();
      }
    }
  }

  private getTriggerValues() {
    if (this.triggerClock < 0) return { armX: 0, spineX: 0, shoulderZ: 0, wristX: 0 };

    const tc = this.triggerClock;
    let armX = 0, spineX = 0, shoulderZ = 0, wristX = 0;

    if (tc < 0.18) {
      const p = smoothstep(tc / 0.18);
      armX = p * 0.25;
      spineX = p * 0.04;
      shoulderZ = -p * 0.03;
    } else if (tc < 0.30) {
      const p = (tc - 0.18) / 0.12;
      armX = 0.25 - p * 0.08;
      wristX = -p * 0.05;
      spineX = 0.04 - p * 0.02;
      shoulderZ = -0.03 + p * 0.01;
    } else {
      const p = smoothstep((tc - 0.30) / 0.35);
      armX = 0.17 * (1 - p);
      wristX = -0.05 * (1 - p);
      spineX = 0.02 * (1 - p);
      shoulderZ = -0.02 * (1 - p);
    }

    return { armX, spineX, shoulderZ, wristX };
  }

  getArmTargets(): Record<string, Vec3> {
    const t = this.time;
    const tv = this.getTriggerValues();

    return {
      rightShoulder: { x: 0, y: 0, z: -0.05 + tv.shoulderZ },
      rightUpperArm: {
        x: 1.4 + tv.armX + this.n("ruX").get(t, 0.01),
        y: 0,
        z: -1.3,
      },
      rightLowerArm: { x: 0, y: 0.0, z: 0 },
      rightHand: {
        x: tv.wristX + this.n("rhX").get(t, 0.02),
        y: 0,
        z: 0,
      },
      leftShoulder: { x: 0, y: 0, z: 0.01 },
      leftUpperArm: {
        x: 0.03,
        y: 0,
        z: 1.05 + this.n("luZ").get(t, 0.01),
      },
      leftLowerArm: { x: 0, y: 0, z: 0.08 },
      leftHand: { x: 0, y: 0, z: 0 },
    };
  }

  getHeadOffset(): Vec3 {
    const t = this.time;
    // 突き出し時に少し前を向く
    const headThrust = (this.triggerClock >= 0 && this.triggerClock < 0.3) ? 0.04 : 0;
    return {
      x: headThrust + this.n("hx").get(t, 0.008),
      y: this.n("hy").get(t, 0.005),
      z: 0,
    };
  }

  getSpineOffset(): Vec3 {
    const tv = this.getTriggerValues();
    return {
      x: 0.02 + tv.spineX + this.n("breath").get(this.time, 0.003),
      y: 0, z: 0,
    };
  }

  getHipsOffset(): Vec3 { return ZERO; }

  getFingers(side: "left" | "right"): FingerCurls {
    if (side === "right") {
      // ピストル: 人差し指+親指伸ばし、他は握る
      return { thumb: -0.05, index: 0.0, middle: -1.0, ring: -1.0, little: -1.0 };
    }
    return { thumb: -0.15, index: -0.25, middle: -0.3, ring: -0.35, little: -0.4 };
  }
}

// ================================================================
// ⑤ RelaxedCrossArmsGesture 😌
// 腕組み、3〜5秒ごとに重心シフト＆頭傾け
// idle 用ジェスチャーとしても使える
// ================================================================

class RelaxedCrossArmsGesture extends BaseGesture {
  readonly name = "arms_crossed";

  private weightTarget = 0;
  private weightCurrent = 0;
  private weightTimer = 0;
  private weightInterval = 4;

  private headTiltTarget = 0;
  private headTiltCurrent = 0;

  enter() {
    super.enter();
    this.weightTimer = 0;
    this.weightInterval = 3 + Math.random() * 2;
    this.weightTarget = 0;
    this.headTiltTarget = (Math.random() - 0.5) * 0.08;
    this.headTiltCurrent = 0;
  }

  update(dt: number, talking: boolean) {
    super.update(dt, talking);

    this.weightTimer += dt;
    if (this.weightTimer > this.weightInterval) {
      this.weightTimer = 0;
      this.weightInterval = 3 + Math.random() * 2;
      this.weightTarget = (Math.random() - 0.5) * 0.02;
      this.headTiltTarget = (Math.random() - 0.5) * 0.08;
    }
    this.weightCurrent = lerp(this.weightCurrent, this.weightTarget, dt * 0.8);
    this.headTiltCurrent = lerp(this.headTiltCurrent, this.headTiltTarget, dt * 1.0);
  }

  getArmTargets(): Record<string, Vec3> {
    const t = this.time;
    return {
      rightShoulder: { x: 0, y: 0, z: -0.04 },
      rightUpperArm: {
        x: 0.4 + this.n("ruX").get(t, 0.008),
        y: -0.4,
        z: -0.55,
      },
      rightLowerArm: { x: 0, y: 1.35, z: -0.05 },
      rightHand: { x: 0, y: 0, z: 0 },

      leftShoulder: { x: 0, y: 0, z: 0.03 },
      leftUpperArm: {
        x: 0.35 + this.n("luX").get(t, 0.006),
        y: 0.35,
        z: 0.6,
      },
      leftLowerArm: { x: 0, y: -1.3, z: 0.05 },
      leftHand: { x: 0, y: 0, z: 0 },
    };
  }

  getHeadOffset(): Vec3 {
    const t = this.time;
    return {
      x: this.n("hx").get(t, 0.008),
      y: this.n("hy").get(t, 0.01),
      z: this.headTiltCurrent,
    };
  }

  getSpineOffset(): Vec3 {
    return {
      x: -0.02 + this.n("breath").get(this.time, 0.003),
      y: 0,
      z: this.weightCurrent,
    };
  }

  getHipsOffset(): Vec3 {
    return {
      x: 0,
      y: this.weightCurrent * 0.5,
      z: this.n("hipZ").get(this.time, 0.004),
    };
  }

  getFingers(side: "left" | "right"): FingerCurls {
    return { thumb: -0.6, index: -1.0, middle: -1.0, ring: -1.0, little: -1.0 };
  }
}

// ================================================================
// Idle（ニュートラル立ち）
// ================================================================

class IdleGesture extends BaseGesture {
  readonly name = "idle";

  getArmTargets(): Record<string, Vec3> {
    const t = this.time;
    return {
      rightShoulder: { x: 0, y: 0, z: 0 },
      rightUpperArm: { x: 0, y: 0, z: -1.35 + this.n("ruZ").get(t, 0.005) },
      rightLowerArm: { x: 0, y: 0, z: -0.08 },
      rightHand: { x: 0, y: 0, z: 0 },
      leftShoulder: { x: 0, y: 0, z: 0 },
      leftUpperArm: { x: 0, y: 0, z: 1.35 + this.n("luZ").get(t, 0.005) },
      leftLowerArm: { x: 0, y: 0, z: 0.08 },
      leftHand: { x: 0, y: 0, z: 0 },
    };
  }

  getHeadOffset(): Vec3 {
    return { x: this.n("hx").get(this.time, 0.005), y: 0, z: 0 };
  }

  getSpineOffset(): Vec3 {
    return { x: this.n("breath").get(this.time, 0.003), y: 0, z: 0 };
  }

  getHipsOffset(): Vec3 {
    return { x: 0, y: this.n("hy").get(this.time, 0.003), z: 0 };
  }

  getFingers(side: "left" | "right"): FingerCurls {
    return { thumb: -0.15, index: -0.25, middle: -0.3, ring: -0.35, little: -0.4 };
  }
}

// ================================================================
// GestureController
// ================================================================

const GESTURE_FACTORIES: Record<string, () => BaseGesture> = {
  thinking:     () => new ThinkingGesture(),
  explain_one:  () => new ExplainOneHandGesture(),
  explain_both: () => new ExplainBothHandsGesture(),
  emphasize:    () => new FingerGunEmphasisGesture(),
  arms_crossed: () => new RelaxedCrossArmsGesture(),
  idle:         () => new IdleGesture(),
  relaxed:      () => new IdleGesture(),
};

/** slerp で制御する腕系ボーン */
const ARM_BONES = [
  "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand",
  "leftShoulder",  "leftUpperArm",  "leftLowerArm",  "leftHand",
] as const;

/** 指ボーンマッピング */
const FINGER_MAP = [
  { name: "Thumb",  segs: ["Metacarpal", "Proximal", "Distal"],       key: "thumb"  },
  { name: "Index",  segs: ["Proximal", "Intermediate", "Distal"],     key: "index"  },
  { name: "Middle", segs: ["Proximal", "Intermediate", "Distal"],     key: "middle" },
  { name: "Ring",   segs: ["Proximal", "Intermediate", "Distal"],     key: "ring"   },
  { name: "Little", segs: ["Proximal", "Intermediate", "Distal"],     key: "little" },
] as const;

export class GestureController {
  private humanoid: VRMHumanoid;
  private current: BaseGesture;
  private previous: BaseGesture | null = null;
  private transitionT = 1;         // 0→1 で遷移完了
  private transitionDur = 0.5;     // 秒

  private fingerState = new Map<string, number>();
  private breathNoise = new DriftNoise();
  private breathTime = 0;

  // slerp 用テンポラリ
  private _euler = new THREE.Euler();
  private _quat = new THREE.Quaternion();

  /** slerp の速度係数 (dt にかける) */
  private slerpK = 4;

  constructor(humanoid: VRMHumanoid) {
    this.humanoid = humanoid;
    this.current = new IdleGesture();
    this.current.enter();
  }

  // ---- 公開 API ----

  /** ジェスチャーを切り替え（同名なら無視） */
  switchGesture(name: string): void {
    if (this.current.name === name) return;
    const factory = GESTURE_FACTORIES[name];
    if (!factory) return;

    this.previous = this.current;
    this.previous.exit();
    this.current = factory();
    this.current.enter();
    this.transitionT = 0;
  }

  /** ピストル突き出しトリガー */
  triggerEmphasis(): void {
    if (this.current instanceof FingerGunEmphasisGesture) {
      this.current.trigger();
    }
  }

  /** 頭への加算オフセット（外部で head ジェスチャーに加算） */
  getHeadOffset(): Vec3 {
    return this.blend(
      (g) => g.getHeadOffset(),
    );
  }

  /** 脊椎への加算オフセット（外部で body_motion に加算） */
  getSpineOffset(): Vec3 {
    return this.blend(
      (g) => g.getSpineOffset(),
    );
  }

  /** 腰への加算オフセット */
  getHipsOffset(): Vec3 {
    return this.blend(
      (g) => g.getHipsOffset(),
    );
  }

  /** 毎フレーム呼び出す */
  update(dt: number, talking: boolean): void {
    // 遷移進行
    if (this.transitionT < 1) {
      this.transitionT = Math.min(1, this.transitionT + dt / this.transitionDur);
      if (this.transitionT >= 1) this.previous = null;
    }

    // ジェスチャー内部更新
    this.current.update(dt, talking);
    if (this.previous) this.previous.update(dt, talking);

    this.breathTime += dt;

    // ---- 腕ボーンを slerp で適用 ----
    const curTargets = this.current.getArmTargets(talking);
    const prevTargets = this.previous?.getArmTargets(talking);
    const sf = Math.min(this.slerpK * dt, 1);

    const breath = this.breathNoise.get(this.breathTime * 0.8, 1);
    const breathAmp = talking ? 0.008 : 0.004;

    for (const bone of ARM_BONES) {
      const node = this.humanoid.getNormalizedBoneNode(bone);
      if (!node) continue;

      let tgt = curTargets[bone] || ZERO;

      // 遷移ブレンド
      if (prevTargets && this.transitionT < 1) {
        const prev = prevTargets[bone] || ZERO;
        const w = smoothstep(this.transitionT);
        tgt = {
          x: lerp(prev.x, tgt.x, w),
          y: lerp(prev.y, tgt.y, w),
          z: lerp(prev.z, tgt.z, w),
        };
      }

      // 呼吸を肩に加算
      let z = tgt.z;
      if (bone === "leftShoulder")  z += breath * breathAmp;
      if (bone === "rightShoulder") z -= breath * breathAmp;

      this._euler.set(tgt.x, tgt.y, z);
      this._quat.setFromEuler(this._euler);
      node.quaternion.slerp(this._quat, sf);
    }

    // ---- 指ボーン ----
    this.applyFingers("left",  sf, talking);
    this.applyFingers("right", sf, talking);
  }

  // ---- 内部 ----

  private blend(fn: (g: BaseGesture) => Vec3): Vec3 {
    const curr = fn(this.current);
    if (!this.previous || this.transitionT >= 1) return curr;
    const prev = fn(this.previous);
    const w = smoothstep(this.transitionT);
    return {
      x: lerp(prev.x, curr.x, w),
      y: lerp(prev.y, curr.y, w),
      z: lerp(prev.z, curr.z, w),
    };
  }

  private applyFingers(side: "left" | "right", sf: number, talking: boolean): void {
    let curls = this.current.getFingers(side);

    if (this.previous && this.transitionT < 1) {
      const prev = this.previous.getFingers(side);
      const w = smoothstep(this.transitionT);
      curls = {
        thumb:  lerp(prev.thumb,  curls.thumb,  w),
        index:  lerp(prev.index,  curls.index,  w),
        middle: lerp(prev.middle, curls.middle, w),
        ring:   lerp(prev.ring,   curls.ring,   w),
        little: lerp(prev.little, curls.little, w),
      };
    }

    for (const f of FINGER_MAP) {
      const curl = curls[f.key as keyof FingerCurls];
      for (const seg of f.segs) {
        const boneName = `${side}${f.name}${seg}`;
        const node = this.humanoid.getNormalizedBoneNode(boneName);
        if (!node) continue;

        const key = `f_${boneName}`;
        const cur = this.fingerState.get(key) ?? 0;
        const next = lerp(cur, curl, sf);
        this.fingerState.set(key, next);
        node.rotation.z = next;
      }
    }
  }
}
