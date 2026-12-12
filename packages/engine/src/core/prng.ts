import type { RngState } from '../contracts';

/** 32 位无符号循环左移。 */
const rotateLeft = (value: number, bits: number): number => (value << bits) | (value >>> (32 - bits));

/** SplitMix32 种子扩展器：将单个整型种子打散为 4 个独立 uint32 初始化 xoshiro128** 状态。 */
function splitMix32(seed: number): () => number {
  let current = seed >>> 0;
  return () => {
    current = (current + 0x9e3779b9) >>> 0;
    let value = Math.imul(current ^ (current >>> 16), 0x21f0aaad);
    value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
    return (value ^ (value >>> 15)) >>> 0;
  };
}

/**
 * 可序列化确定性伪随机数生成器（xoshiro128**）。
 * 引擎内禁止使用 Math.random()，所有掉落、伤害浮动与概率判定均通过本类保证在线与离线一致。
 */
export class DeterministicRng {
  private state: RngState;

  constructor(seed: number) {
    if (!Number.isSafeInteger(seed)) throw new RangeError('Seed must be a safe integer');
    const next = splitMix32(seed);
    this.state = [next(), next(), next(), next()];
  }

  /** 从存档中保存的 4×uint32 状态精确恢复随机数序列（全零状态为非法状态）。 */
  static fromState(state: RngState): DeterministicRng {
    if (state.length !== 4 || state.every((value) => value === 0) || state.some((value) => value !== (value >>> 0))) {
      throw new RangeError('Invalid xoshiro128** state');
    }
    const rng = new DeterministicRng(0);
    rng.state = [...state];
    return rng;
  }

  getState(): RngState { return [...this.state]; }

  nextUint32(): number {
    const [a, b, c, d] = this.state;
    const result = Math.imul(rotateLeft(Math.imul(b, 5), 7), 9) >>> 0;
    const nextD = d ^ b;
    this.state[0] = (a ^ nextD) >>> 0;
    this.state[1] = (b ^ c ^ a) >>> 0;
    this.state[2] = (c ^ a ^ (b << 9)) >>> 0;
    this.state[3] = rotateLeft(nextD, 11) >>> 0;
    return result;
  }

  /** 返回 [0, 1) 区间内均匀分布的浮点数。 */
  nextFloat(): number { return this.nextUint32() / 0x100000000; }

  /** 返回 [min, max] 闭区间内的安全随机整数。 */
  nextInt(min: number, max: number): number {
    const range = max - min + 1;
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || !Number.isSafeInteger(range) || range < 1) {
      throw new RangeError('Invalid random integer bounds');
    }
    return min + Math.floor(this.nextFloat() * range);
  }

  /** 按概率 chance（0~1）执行一次伯努利判定。 */
  rollChance(chance: number): boolean { return chance >= 1 || (chance > 0 && this.nextFloat() < chance); }
}

/** 基于确定性 PRNG 按权重随机抽取一条候选条目（用于怪物选招与掉落表抽取）。 */
export function weightedPick<T extends { weight: number }>(entries: readonly T[], rng: DeterministicRng): T | undefined {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (total === 0) return undefined;
  if (!Number.isFinite(total)) throw new RangeError('Non-finite weight total');
  let roll = rng.nextFloat() * total;
  for (const entry of entries) {
    roll -= entry.weight;
    if (roll < 0) return entry;
  }
  return entries.at(-1);
}
