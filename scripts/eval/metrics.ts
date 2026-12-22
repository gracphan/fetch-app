// Retrieval metrics. Each ranked list is an array of booleans in rank order:
// true = labeled "match", false = labeled "not a match".

// Share of the top k that are matches. If fewer than k results exist,
// divides by the number that exist.
export function precisionAtK(ranked: boolean[], k: number): number {
    const top = ranked.slice(0, k)
    return top.length === 0 ? 0 : top.filter(Boolean).length / top.length
}

// Share of all matches in the list that appear in the top k.
export function recallAtK(ranked: boolean[], k: number): number {
    const total = ranked.filter(Boolean).length
    return total === 0 ? 0 : ranked.slice(0, k).filter(Boolean).length / total
}

// 1 / rank of the first match (1 if it's first, 0.5 if second, 0 if none).
export function reciprocalRank(ranked: boolean[]): number {
    const i = ranked.indexOf(true)
    return i === -1 ? 0 : 1 / (i + 1)
}

export function mean(values: number[]): number {
    return values.length === 0 ? NaN : values.reduce((a, b) => a + b, 0) / values.length
}

// Nearest-rank percentile, p in [0, 100].
export function percentile(values: number[], p: number): number {
    if (values.length === 0) return NaN
    const sorted = [...values].sort((a, b) => a - b)
    const rank = Math.ceil((p / 100) * sorted.length)
    return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]
}

export interface ThresholdRow {
    threshold: number
    kept: number // results scoring above the threshold (what would be shown/emailed)
    truePositives: number
    falsePositives: number
    precision: number
    recall: number
    f1: number
}

// One way of deciding what to show (e.g. "DINOv2 > 0.70"), and how it did.
export interface OperatingPoint {
    rule: string
    kept: number
    truePositives: number
    falsePositives: number
    precision: number
    recall: number
}

// Applies a show/hide rule to labeled items.
export function evaluateRule<T extends { isMatch: boolean }>(
    items: T[],
    rule: string,
    show: (item: T) => boolean
): OperatingPoint {
    const positives = items.filter(i => i.isMatch).length
    const kept = items.filter(show)
    const tp = kept.filter(i => i.isMatch).length
    return {
        rule,
        kept: kept.length,
        truePositives: tp,
        falsePositives: kept.length - tp,
        precision: kept.length === 0 ? 0 : tp / kept.length,
        recall: positives === 0 ? 0 : tp / positives,
    }
}

// The point that shows the most correct results while staying at or above the
// target precision (ties go to fewer wrong results). Null if none reaches it.
// This compares methods whose scores are on different scales fairly.
export function bestAtPrecision(points: OperatingPoint[], target: number): OperatingPoint | null {
    let best: OperatingPoint | null = null
    for (const p of points) {
        if (p.kept === 0 || p.precision < target) continue
        if (!best || p.truePositives > best.truePositives ||
            (p.truePositives === best.truePositives && p.falsePositives < best.falsePositives)) best = p
    }
    return best
}

// For each threshold, treats similarity > threshold as "shown to the user",
// the same rule the app uses.
export function thresholdSweep(
    items: { similarity: number; isMatch: boolean }[],
    thresholds: number[]
): ThresholdRow[] {
    const positives = items.filter(i => i.isMatch).length
    return thresholds.map(threshold => {
        const kept = items.filter(i => i.similarity > threshold)
        const tp = kept.filter(i => i.isMatch).length
        const precision = kept.length === 0 ? 0 : tp / kept.length
        const recall = positives === 0 ? 0 : tp / positives
        const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)
        return { threshold, kept: kept.length, truePositives: tp, falsePositives: kept.length - tp, precision, recall, f1 }
    })
}
