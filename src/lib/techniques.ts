import type { Key } from './i18n';
import type { StudyTechnique } from './types';

export type UtilityTier = 'high' | 'mid' | 'low';

export interface TechniqueMeta {
  id: StudyTechnique;
  tier: UtilityTier;
  tierKey: Key;
  key: Key;
  howKey: Key;
  bestForKey: Key;
}

/** Shared study technique catalog grouped by relative learning utility. */
export const TECHNIQUES: readonly TechniqueMeta[] = [
  { id: 'retrieval', tier: 'high', tierKey: 'tierHigh', key: 'tech_retrieval', howKey: 'tech_retrieval_how', bestForKey: 'tech_retrieval_best' },
  { id: 'spaced_review', tier: 'high', tierKey: 'tierHigh', key: 'tech_spaced_review', howKey: 'tech_spaced_review_how', bestForKey: 'tech_spaced_review_best' },
  { id: 'interleaved', tier: 'mid', tierKey: 'tierMid', key: 'tech_interleaved', howKey: 'tech_interleaved_how', bestForKey: 'tech_interleaved_best' },
  { id: 'self_explain', tier: 'mid', tierKey: 'tierMid', key: 'tech_self_explain', howKey: 'tech_self_explain_how', bestForKey: 'tech_self_explain_best' },
  { id: 'elaboration', tier: 'mid', tierKey: 'tierMid', key: 'tech_elaboration', howKey: 'tech_elaboration_how', bestForKey: 'tech_elaboration_best' },
  { id: 'dual_coding', tier: 'mid', tierKey: 'tierMid', key: 'tech_dual_coding', howKey: 'tech_dual_coding_how', bestForKey: 'tech_dual_coding_best' },
  { id: 'passive_read', tier: 'low', tierKey: 'tierLow', key: 'tech_passive_read', howKey: 'tech_passive_read_how', bestForKey: 'tech_passive_read_best' },
];

export const getTechniqueMeta = (id?: StudyTechnique): TechniqueMeta | undefined =>
  id ? TECHNIQUES.find((item) => item.id === id) : undefined;
