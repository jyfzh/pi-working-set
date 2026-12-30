import { truncateToWidth, type Component, type TUI } from "@earendil-works/pi-tui"
import type { Theme } from "@earendil-works/pi-coding-agent"

const MAX_FILE_ROWS = 8

export interface ReviewFile {
  path: string
  added: number
  removed: number
}

interface FileGroup {
  directory: string
  files: ReviewFile[]
}

type RenderEntry =
  | { type: "dir"; directory: string }
  | { type: "file"; file: ReviewFile; fileIdx: number }

function groupFilesByDirectory(files: ReviewFile[]): FileGroup[] {
  const groups = new Map<string, ReviewFile[]>()

  for (const file of files) {
    const parts = file.path.split("/")
    const dir = parts.length > 1 ? parts.slice(0, -1).join("/") : "."
    if (!groups.has(dir)) {
      groups.set(dir, [])
    }
    groups.get(dir)!.push(file)
  }

  return Array.from(groups.entries()).map(([directory, files]) => {
    return { directory, files }
  })
}


export class ReviewPanel implements Component {
  private files: ReviewFile[] = []
  private selected = 0
  private selectedFilePath: string | null = null
  private active = false

  // Viewport state - file-centric
  private firstVisibleFileIdx = 0
  private fileRenderIndices: (number | undefined)[] = []
  private renderEntries: RenderEntry[] = []

  constructor(
    private readonly theme: Theme,
    private readonly tui: TUI,
  ) { }

  invalidate(): void { }

  setSelectedFilePath(path: string): void {
    this.selectedFilePath = path
    const idx = this.files.findIndex(f => f.path === path)
    if (idx >= 0) {
      this.selected = idx
    }
  }

  getSelectedFile(): ReviewFile | null {
    return this.selectedFilePath
      ? this.files.find(f => f.path === this.selectedFilePath) ?? null
      : this.files[this.selected] ?? null
  }

  setFiles(files: ReviewFile[]): void {
    // Group files by directory first, then flatten so this.files matches visual order exactly
    const groups = groupFilesByDirectory(files)
    this.files = groups.flatMap(g => g.files)

    // Restore selection by file path using the newly ordered this.files
    if (this.selectedFilePath) {
      const idx = this.files.findIndex(f => f.path === this.selectedFilePath)
      if (idx >= 0) {
        this.selected = idx
      } else {
        this.selected = 0
        this.selectedFilePath = null
      }
    } else {
      this.selected = Math.min(this.selected, Math.max(0, this.files.length - 1))
    }

    this.renderEntries = []

    let flatFileIdx = 0
    for (const group of groups) {
      this.renderEntries.push({ type: "dir", directory: group.directory })
      for (const file of group.files) {
        this.renderEntries.push({
          type: "file",
          file,
          fileIdx: flatFileIdx++,
        })
      }
    }

    // Build fileIdx -> renderEntries index mapping
    this.fileRenderIndices = new Array(this.files.length)
    for (let i = 0; i < this.renderEntries.length; i++) {
      const entry = this.renderEntries[i]
      if (entry.type === "file") {
        this.fileRenderIndices[entry.fileIdx] = i
      }
    }

    this.firstVisibleFileIdx = 0
    this.tui.requestRender()
  }

  moveSelection(delta: number): void {
    if (this.files.length === 0) return
    const newSelected = Math.max(0, Math.min(this.files.length - 1, this.selected + delta))
    if (newSelected === this.selected) return
    this.selected = newSelected
    this.selectedFilePath = this.files[newSelected]?.path ?? null
    this.scrollToSelection()
    this.tui.requestRender()
  }

  setActive(active: boolean): void {
    this.active = active
    this.tui.requestRender()
  }

  render(width: number): string[] {
    const theme = this.theme
    const lines: string[] = []
    lines.push(truncateToWidth(theme.fg("borderMuted", "─".repeat(width)), width))

    if (this.files.length === 0) {
      return lines
    }

    // File-centric viewport: exactly MAX_FILE_ROWS files with their dir headers
    const lastVisibleFileIdx = Math.min(
      this.files.length - 1,
      this.firstVisibleFileIdx + MAX_FILE_ROWS - 1
    )

    // Handle edge case where firstVisibleFileIdx is beyond file count
    if (this.firstVisibleFileIdx >= this.files.length) {
      this.firstVisibleFileIdx = Math.max(0, this.files.length - MAX_FILE_ROWS)
    }

    const [startRenderIdx, endRenderIdx] = this.getRenderSliceForFiles(
      this.firstVisibleFileIdx,
      lastVisibleFileIdx
    )
    const visible = this.renderEntries.slice(startRenderIdx, endRenderIdx)

    for (const entry of visible) {
      if (entry.type === "dir") {
        lines.push(truncateToWidth(
          theme.fg("dim", "  " + entry.directory + "/"),
          width
        ))
      } else {
        const highlighted = this.active && entry.fileIdx === this.selected
        const marker = entry.fileIdx === this.selected ? "▸" : " "
        const filename = entry.file.path.split("/").pop() || ""
        const path = theme.fg(
          highlighted ? "accent" : "muted",
          " " + marker + " " + filename
        )
        const diffStats = theme.fg("success", `+${entry.file.added}`) +
          " " + theme.fg("error", `−${entry.file.removed}`)
        lines.push(truncateToWidth(path + " " + diffStats, width))
      }
    }

    // Bottom scroll indicator: hidden files below last visible file
    const hiddenFilesBelow = this.files.length - lastVisibleFileIdx - 1
    if (hiddenFilesBelow > 0) {
      lines.push(truncateToWidth(
        theme.fg("dim", `  ... ${hiddenFilesBelow} more file${hiddenFilesBelow === 1 ? "" : "s"}`),
        width
      ))
    }

    return lines
  }

  private getRenderSliceForFiles(firstFileIdx: number, lastFileIdx: number): [number, number] {
    // Validate inputs
    if (firstFileIdx > lastFileIdx || firstFileIdx >= this.files.length || lastFileIdx < 0) {
      return [0, 0]
    }

    // Clamp to valid range
    const clampedFirst = Math.max(0, Math.min(firstFileIdx, this.files.length - 1))
    const clampedLast = Math.max(0, Math.min(lastFileIdx, this.files.length - 1))

    const firstRenderIdx = this.fileRenderIndices[clampedFirst]
    const lastRenderIdx = this.fileRenderIndices[clampedLast]

    // Mapping should always exist now, but defensive check
    if (firstRenderIdx === undefined || lastRenderIdx === undefined) {
      console.warn('[getRenderSliceForFiles] Missing render index mapping')
      return [0, 0]
    }

    // Include preceding dir header for first file
    const start = (firstRenderIdx > 0 && this.renderEntries[firstRenderIdx - 1].type === "dir")
      ? firstRenderIdx - 1
      : firstRenderIdx

    const end = lastRenderIdx + 1

    return [start, end]
  }

  private scrollToSelection(): void {
    if (this.files.length === 0) return

    // Keep selected in [firstVisibleFileIdx, firstVisibleFileIdx + MAX_FILE_ROWS - 1]
    if (this.selected < this.firstVisibleFileIdx) {
      this.firstVisibleFileIdx = this.selected
    } else if (this.selected > this.firstVisibleFileIdx + MAX_FILE_ROWS - 1) {
      this.firstVisibleFileIdx = this.selected - MAX_FILE_ROWS + 1
    }

    // Clamp to valid range
    const maxFirstVisible = Math.max(0, this.files.length - MAX_FILE_ROWS)
    this.firstVisibleFileIdx = Math.min(this.firstVisibleFileIdx, maxFirstVisible)
  }
}
