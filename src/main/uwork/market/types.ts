/** Public company skill catalog records; installed skills have a separate owner. */

/** One published SkillHub skill, identified by its canonical slug. */
export interface CompanySkill {
  /** Bare global slug or a namespace and slug joined by `--`. */
  readonly slug: string
  /** Plain display text supplied by the catalog. */
  readonly title: string
  /** Plain skill description supplied by the catalog. */
  readonly summary: string
  /** Published version selected by the catalog. */
  readonly version: string
}

/** Configured transport and catalog limits. */
export interface CatalogOptions {
  /** SkillHub deployment root; HTTPS except for loopback HTTP. */
  readonly baseUrl: string
  /** Deadline in milliseconds for discovery and every catalog page together. */
  readonly timeoutMs: number
  /** Maximum bytes in one discovery or catalog response. */
  readonly maxResponseBytes: number
  /** Requested skills per upstream page. */
  readonly upstreamPageSize: number
  /** Maximum upstream pages before refusing an incomplete catalog. */
  readonly maxPages: number
  /** Maximum skills retained while reading the complete catalog. */
  readonly maxItems: number
  /** Maximum matches returned in a search result page. */
  readonly resultPageSize: number
}
