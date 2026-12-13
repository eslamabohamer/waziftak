export const STAGES: string[];
export const WITHDRAWN_STAGE: string;
export const PERMISSIONS: Record<string, string[]>;
export function can(role: string, action: string): boolean;
export function matchScore(userSkills?: string[], jobSkills?: string[]): number;
export function missingSkills(userSkills?: string[], jobSkills?: string[]): string[];
export function filterJobs(jobs: any[], f?: any): any[];
export function sortJobs(jobs: any[], sort?: string, skills?: string[]): any[];
export function alertMatches(jobs: any[], alert: any): any[];
export function nextStage(stage: string): string;
export function isWithdrawn(application: any): boolean;
export function isActiveApplication(application: any): boolean;
export function canWithdraw(application: any, seekerEmail?: string | null): boolean;
export function withdrawApplication(applications: any[], applicationId: string, seekerEmail?: string | null): any[];
export function activeApplicationFor(applications: any[], seekerEmail: string, jobId: string): any | null;
export function hasWithdrawnFrom(applications: any[], seekerEmail: string, jobId: string): boolean;
export function salaryLabel(j: any, lang?: string): string;
export function salaryMidpoint(job: any): number | null;
export function median(values?: number[]): number | null;
export const SALARY_NEAR_MEDIAN_PCT: number;
export interface SalaryBenchmark { category: string | null; sampleSize: number; midpoint: number | null; median: number | null; diffPercent: number | null; verdict: 'above' | 'below' | 'near' | 'insufficient' }
export function salaryBenchmark(jobs: any[], job: any): SalaryBenchmark;
export function jobSimilarity(a: any, b: any): { score: number; sharedSkills: string[] };
export interface SimilarJob { job: any; similarity: number; sharedSkills: string[] }
export function similarJobs(jobs: any[], job: any, limit?: number): SimilarJob[];
export const COMPARE_MAX: number;
export function isComparable(job: any): boolean;
export interface ToggleCompareResult { ids: string[]; action: 'added' | 'removed' | 'rejected'; message: string | null }
export function toggleCompare(selectedIds: string[], job: any): ToggleCompareResult;
export function pruneCompare(selectedIds: string[], jobs: any[]): string[];
export interface CompareEntry { job: any; midpoint: number | null; match: number | null; missing: string[] | null; best: { salary: boolean; match: boolean; applicants: boolean; newest: boolean } }
export function compareJobs(jobs: any[], skills?: string[]): CompareEntry[];
export interface CompareCell { jobId: string; text: string; best: boolean; bestLabel: string | null }
export interface CompareRow { key: string; label: string; cells: CompareCell[] }
export function compareRows(jobs: any[], skills?: string[]): CompareRow[];
export function validateAuth(v: any, mode: string): Record<string, string>;
export function validateJob(j: any): Record<string, string>;
export function validateApplication(a: any): Record<string, string>;
export interface Recommendation { job: any; score: number; match: number; reasons: { ar: string; en: string }[] }
export function recommendJobs(jobs?: any[], profile?: any, events?: any[], followedCompanyIds?: string[], limit?: number): Recommendation[];
