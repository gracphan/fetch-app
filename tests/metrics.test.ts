import { describe, expect, it } from 'vitest'
import { percentile, precisionAtK, recallAtK, reciprocalRank, thresholdSweep } from '../scripts/eval/metrics'

// Ranked list: true = labeled match. Matches at ranks 2 and 4.
const ranked = [false, true, false, true, false, false]

describe('ranking metrics', () => {
    it('precisionAtK counts matches in the top k', () => {
        expect(precisionAtK(ranked, 5)).toBe(2 / 5)
        expect(precisionAtK(ranked, 2)).toBe(1 / 2)
    })

    it('precisionAtK divides by the list length when it is shorter than k', () => {
        expect(precisionAtK([true, false], 5)).toBe(1 / 2)
        expect(precisionAtK([], 5)).toBe(0)
    })

    it('recallAtK is the share of all matches found in the top k', () => {
        expect(recallAtK(ranked, 1)).toBe(0)
        expect(recallAtK(ranked, 2)).toBe(1 / 2)
        expect(recallAtK(ranked, 5)).toBe(1)
        expect(recallAtK([false, false], 5)).toBe(0)
    })

    it('reciprocalRank uses the first match', () => {
        expect(reciprocalRank(ranked)).toBe(1 / 2)
        expect(reciprocalRank([true])).toBe(1)
        expect(reciprocalRank([false, false])).toBe(0)
    })
})

describe('percentile', () => {
    it('uses the nearest rank', () => {
        const values = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5]
        expect(percentile(values, 50)).toBe(5)
        expect(percentile(values, 95)).toBe(10)
        expect(percentile(values, 0)).toBe(1)
        expect(percentile([], 50)).toBeNaN()
    })
})

describe('thresholdSweep', () => {
    // The pig pillow case: a costume outscored a real match.
    const items = [
        { similarity: 0.944, isMatch: false },
        { similarity: 0.939, isMatch: true },
        { similarity: 0.86, isMatch: false },
        { similarity: 0.8, isMatch: true },
    ]

    it('keeps only scores strictly above the cutoff, like the app', () => {
        const [row] = thresholdSweep(items, [0.86])
        expect(row.kept).toBe(2) // 0.86 itself is dropped
    })

    it('computes precision, recall and F1', () => {
        const [row] = thresholdSweep(items, [0.85])
        expect(row).toMatchObject({ kept: 3, truePositives: 1, falsePositives: 2 })
        expect(row.precision).toBeCloseTo(1 / 3)
        expect(row.recall).toBeCloseTo(1 / 2)
        expect(row.f1).toBeCloseTo(0.4)
    })

    it('handles a cutoff that keeps nothing', () => {
        const [row] = thresholdSweep(items, [0.99])
        expect(row).toMatchObject({ kept: 0, precision: 0, recall: 0, f1: 0 })
    })
})
