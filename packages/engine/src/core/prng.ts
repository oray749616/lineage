import type { RngState } from '../contracts';

const rotateLeft = (value: number, bits: number): number => (value << bits) | (value >>> (32 - bits));

function splitMix32(seed: number): () => number {
  let current = seed >>> 0;
  return () => {
    current = (current + 0x9e3779b9) >>> 0;
    let value = Math.imul(current ^ (current >>> 16), 0x21f0aaad);
    value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
    return (value ^ (value >>> 15)) >>> 0;
  };
}

export class DeterministicRng {
  private state: RngState;

  constructor(seed: number) {
    if (!Number.isSafeInteger(seed)) throw new RangeError('Seed must be a safe integer');
    const next = splitMix32(seed);
    this.state = [next(), next(), next(), next()];
  }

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

  nextFloat(): number { return this.nextUint32() / 0x100000000; }

  nextInt(min: number, max: number): number {
    const range = max - min + 1;
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || !Number.isSafeInteger(range) || range < 1) {
      throw new RangeError('Invalid random integer bounds');
    }
    return min + Math.floor(this.nextFloat() * range);
  }

  rollChance(chance: number): boolean { return chance >= 1 || (chance > 0 && this.nextFloat() < chance); }
}
