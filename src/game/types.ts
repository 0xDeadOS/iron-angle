export * from '../shared/types';
import type { Vec2 } from '../shared/types';

export interface Particle {
  pos: Vec2;
  vel: Vec2;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  glow?: boolean;
}

export interface FloatingText {
  pos: Vec2;
  vel: Vec2;
  text: string;
  subText?: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface Shockwave {
  pos: Vec2;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}
