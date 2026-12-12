/** Fixed-capacity history of samples; null marks a gap (no data). */
export class RingBuffer {
    /**
     * @param {number} capacity - Maximum samples kept; must be a positive integer.
     */
    constructor(capacity) {
        if (!Number.isInteger(capacity) || capacity <= 0)
            throw new Error(`RingBuffer capacity must be a positive integer, got ${capacity}`);
        this._capacity = capacity;
        this._items = [];
        /** The samples pushed since it was made or last cleared, those dropped since included. */
        this._pushCount = 0;
    }

    /**
     * Appends a sample, dropping the oldest when full.
     *
     * @param {number|null} value - Sample, or null for a gap.
     * @returns {void}
     */
    push(value) {
        this._items.push(value);
        this._pushCount += 1;
        if (this._items.length > this._capacity)
            this._items.shift();
    }

    /**
     * @returns {Array<number|null>} All samples, oldest first (a copy).
     */
    values() {
        return [...this._items];
    }

    /**
     * One sample by its age, counted back from the newest, read in place: no copy of the history is made.
     *
     * @param {number} ageSlots - How many samples older than the newest it is: 0 for the newest.
     * @returns {number|null} The sample; null for a gap, and for an age that is not a whole number from 0 or is
     *     past the oldest sample.
     */
    valueAtAge(ageSlots) {
        if (!Number.isInteger(ageSlots) || ageSlots < 0 || ageSlots >= this._items.length)
            return null;
        return this._items[this._items.length - 1 - ageSlots];
    }

    /**
     * @returns {number} The samples pushed since it was made or last cleared, those dropped since included: what it
     *     held some pushes ago is told by this count less those pushes.
     */
    get pushCount() {
        return this._pushCount;
    }

    /**
     * @param {number} count - How many of the newest samples to return.
     * @returns {Array<number|null>} The newest samples, oldest first.
     */
    lastValues(count) {
        return count <= 0 ? [] : this._items.slice(-count);
    }

    /**
     * Forgets every sample.
     *
     * @returns {void}
     */
    clear() {
        this._items = [];
        this._pushCount = 0;
    }
}
