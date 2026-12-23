// Questions the game asks, and the shape of an answer.
import type { Target } from './types.ts';

export interface Answer {
  targets?: Target[];
  yes?: boolean;
  mode?: number;
  n?: number;
}
export type PromptKind =
  'mulligan' | 'bottom' | 'target' | 'cards' | 'yesno' | 'mode' | 'scry' | 'manual' | 'respond';
export interface Prompt {
  id: number;
  player: number;
  kind: PromptKind;
  title: string;
  text?: string;
  source?: number;
  options?: Target[];
  min: number;
  max: number;
  modes?: string[];
  intent?: 'harm' | 'help' | 'keep' | 'lose';
  op?: string;
  optional?: boolean;
  surveil?: boolean;
  amount?: number;
}
