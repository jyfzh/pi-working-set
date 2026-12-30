//
// ███████╗███████╗███████╗███████╗██╗ ██████╗ ███╗   ██╗    ████████╗██████╗  █████╗  ██████╗██╗  ██╗███████╗██████╗ 
// ██╔════╝██╔════╝██╔════╝██╔════╝██║██╔═══██╗████╗  ██║    ╚══██╔══╝██╔══██╗██╔══██╗██╔════╝██║ ██╔╝██╔════╝██╔══██╗
// ███████╗█████╗  ███████╗███████╗██║██║   ██║██╔██╗ ██║       ██║   ██████╔╝███████║██║     █████╔╝ █████╗  ██████╔╝
// ╚════██║██╔══╝  ╚════██║╚════██║██║██║   ██║██║╚██╗██║       ██║   ██╔══██╗██╔══██║██║     ██╔═██╗ ██╔══╝  ██╔══██╗
// ███████║███████╗███████║███████║██║╚██████╔╝██║ ╚████║       ██║   ██║  ██║██║  ██║╚██████╗██║  ██╗███████╗██║  ██║
// ╚══════╝╚══════╝╚══════╝╚══════╝╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═╝   ╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝

import type { ExtensionContext } from "@earendil-works/pi-coding-agent"
import { getSnapshotOfWorkingTree, getUntrackedFilesWithContent } from "./git"

interface SessionSnapshot {
  cwd: string
  // Null handles edge case if git isn't available.
  baseline: string | null,
  // Record is used because Map doesn't serialize JSON
  untrackedFilesAtStart: Record<string, string>
  modifiedFiles: string[]
  reviewBaselines?: Record<string, string | null>
  keptChunkStats?: Record<string, { added: number; removed: number }>
}

// This class owns every thing in relationship to a session. 
//1. New session starts → capture baseline + untracked files → save them with pi.appendEntry("review-snapshot", data)
//2. Session resumes → read entries → find the one with customType === "review-snapshot" → restore baseline + untracked files
//3. Session shuts down → don't touch the data, pi keeps the file

export class SessionTracker {
  private baseline!: string | null
  private untrackedFilesAtStart!: Map<string, string>
  private cwd!: string
  private modifiedFiles!: Set<string>
  private reviewBaselines = new Map<string, string | null>()
  private keptChunkStats = new Map<string, { added: number; removed: number }>()

  async init(ctx: ExtensionContext): Promise<void> {
    this.baseline = await getSnapshotOfWorkingTree(ctx.cwd)
    this.untrackedFilesAtStart = await getUntrackedFilesWithContent(ctx.cwd)
    this.cwd = ctx.cwd
    this.modifiedFiles = new Set()
    this.reviewBaselines = new Map()
    this.keptChunkStats = new Map()
  }

  trackFile(path: string): void {
    this.modifiedFiles.add(path)
  }

  untrackFile(path: string): void {
    this.modifiedFiles.delete(path)
    this.reviewBaselines.delete(path)
    this.keptChunkStats.delete(path)
  }

  setReviewBaseline(path: string, content: string | null): void {
    this.reviewBaselines.set(path, content)
  }

  getReviewBaseline(path: string): string | null | undefined {
    return this.reviewBaselines.get(path)
  }

  addKeptChunk(path: string, added: number, removed: number): void {
    const stats = this.keptChunkStats.get(path) ?? { added: 0, removed: 0 }
    stats.added += added
    stats.removed += removed
    this.keptChunkStats.set(path, stats)
  }

  getKeptChunkStats(path: string): { added: number; removed: number } {
    return this.keptChunkStats.get(path) ?? { added: 0, removed: 0 }
  }

  getSnapshot(): SessionSnapshot {
    return {
      cwd: this.cwd,
      baseline: this.baseline,
      untrackedFilesAtStart: Object.fromEntries(this.untrackedFilesAtStart),
      modifiedFiles: Array.from(this.modifiedFiles), // Set -> Array (for JSON)
      reviewBaselines: Object.fromEntries(this.reviewBaselines),
      keptChunkStats: Object.fromEntries(this.keptChunkStats),
    }
  }

  restoreFromSnapshot(entries: readonly { type: string; customType?: string; data?: unknown }[]): void {
    const snapshotData = entries.findLast(
      e => e.type === "custom" && e.customType === "session-snapshot"
    )

    if (snapshotData?.data) {
      const data = snapshotData.data as SessionSnapshot
      this.cwd = data.cwd
      this.baseline = data.baseline
      this.untrackedFilesAtStart = new Map(Object.entries(data.untrackedFilesAtStart))
      this.modifiedFiles = new Set(data.modifiedFiles ?? []) // Array -> Set
      this.reviewBaselines = new Map(Object.entries(data.reviewBaselines ?? {}))
      this.keptChunkStats = new Map(Object.entries(data.keptChunkStats ?? {}))
    }
  }

  getBaseline(): string {
    return this.baseline || ""
  }

  getCWD(): string {
    return this.cwd
  }

  getUntrackedFilesAtStart(): Map<string, string> {
    return this.untrackedFilesAtStart
  }

  getModifiedFiles(): Set<string> {
    return this.modifiedFiles
  }

}
