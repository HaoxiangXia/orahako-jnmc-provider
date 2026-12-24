import type {
  AcademicCompletion,
  AcademicWarning,
  Course,
  CreditBatch,
  CreditDeclaration,
  CreditQueryOptions,
  CreditRecord,
  CreditSummary,
  CurrentWeek,
  EvaluationDetail,
  EvaluationTask,
  Exam,
  ExamStatus,
  GPAStats,
  Grade,
  GradeAnalyticsQueryOptions,
  GradeDistribution,
  GradeStatistics,
  LibraryActivity,
  StudentInfo,
  TermCalendar,
  TrainingPlan,
} from "@orahako/academic-sdk"
import { formatSemesterDisplay, JNMC_SCHEDULE_RULES, normalizeSemesterCode } from "./config"

export interface JnmcScheduleRow {
  kcmc?: string
  jxbmc?: string
  pkrs?: string | number
  teaxms?: string
  zc?: string
  xq?: string | number
  jcdm?: string
  jxcdmc?: string
  pkrq?: string
  kxh?: string
  jxhjmc?: string
  sknrjj?: string
  bzsm?: string
  kcbh?: string
  dgksdm?: string
  flfzmc?: string
}

export interface JnmcGradeRow {
  xnxqmc?: string
  xsbh?: string
  xsxm?: string
  kcbh?: string
  kcmc?: string
  zcj?: string
  cjjd?: string | number
  zxs?: string | number
  xf?: string | number
  kcdlmc?: string
  kcflmc?: string
  xdfsmc?: string
  ksxzdm?: string
  ksxzmc?: string
  cjfsmc?: string
  rwdm?: string
  isactive?: string | number
  ismax?: string | number
  cjbzmc?: string
  tips?: string
  bz?: string
  cjdm?: string
}

export interface JnmcExamRow {
  ksrcdm?: string
  xsbh?: string
  xsxm?: string
  kcmc?: string
  xs?: string | number
  sjbh?: string
  ksxs?: string
  ksrq?: string
  kssj?: string
  zc?: string | number
  xq?: string | number
  jcdm2?: string
  xqmc?: string
  kscdmc?: string
  sfhk?: string
  zwh?: string | number
  ksaplxmc?: string
  kslbmc?: string
  bz?: string
}

export function parseWeekList(raw?: string): number[] {
  if (!raw) return []
  const cleaned = raw.replace(/周/g, "").trim()
  if (!cleaned) return []
  const result = new Set<number>()

  for (const part of cleaned.split(/[,，]/)) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const oddOnly = trimmed.includes("单")
    const evenOnly = trimmed.includes("双")
    const pure = trimmed.replace(/\([^)]*\)|[单双]/g, "").trim()

    const rangeMatch = /^(\d+)\s*[-~～]\s*(\d+)$/.exec(pure)
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1], 10)
      const end = Number.parseInt(rangeMatch[2], 10)
      for (let w = start; w <= end; w++) {
        if (oddOnly && w % 2 === 0) continue
        if (evenOnly && w % 2 !== 0) continue
        result.add(w)
      }
      continue
    }

    const single = Number.parseInt(pure, 10)
    if (!Number.isNaN(single) && single > 0) {
      result.add(single)
    }
  }

  return Array.from(result).sort((a, b) => a - b)
}

export function parseSectionRange(jcdm?: string): { startSection: number; endSection: number } {
  if (!jcdm) return { startSection: 1, endSection: 1 }
  const compact = jcdm.trim()
  if (/^\d{2}(?:\d{2})+$/.test(compact)) {
    const chunks: number[] = []
    for (let i = 0; i < compact.length; i += 2) {
      const n = Number.parseInt(compact.slice(i, i + 2), 10)
      if (!Number.isNaN(n) && n > 0) chunks.push(n)
    }
    if (chunks.length > 0) {
      return { startSection: Math.min(...chunks), endSection: Math.max(...chunks) }
    }
  }

  const nums = compact
    .split(/[,，\-~～\s]+/)
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => !Number.isNaN(n) && n > 0)

  if (nums.length > 0) {
    return {
      startSection: Math.min(...nums),
      endSection: Math.max(...nums),
    }
  }

  return { startSection: 1, endSection: 1 }
}

function uniqueNonEmpty(values: ReadonlyArray<string | undefined>): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of values) {
    const trimmed = raw?.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

function extractRawRows(raw?: Record<string, unknown>): Record<string, unknown>[] {
  if (!raw) return []
  const merged = raw.mergedRows
  if (Array.isArray(merged)) {
    return merged.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
  }
  return [raw]
}

function combineMergedRaw(
  firstRaw: Record<string, unknown> | undefined,
  secondRaw: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  const allRows = [...extractRawRows(firstRaw), ...extractRawRows(secondRaw)]
  if (allRows.length === 0) return undefined
  if (allRows.length === 1) return allRows[0]
  return {
    ...allRows[0],
    mergedRows: allRows,
  }
}

function mergeAdjacentCourses(courses: readonly Course[]): Course[] {
  const mealBreaks = new Set<number>(
    [JNMC_SCHEDULE_RULES.lunchAfter, JNMC_SCHEDULE_RULES.dinnerAfter].filter(
      (n): n is number => typeof n === "number" && Number.isFinite(n)
    )
  )

  interface IndexedCourse {
    index: number
    course: Course
  }

  const groups = new Map<string, IndexedCourse[]>()
  courses.forEach((course, index) => {
    const key = [
      course.name,
      course.weekDay,
      course.weekList?.join(",") ?? course.weeks ?? "",
      course.teacher ?? "",
      course.classroom ?? "",
      course.classType ?? "",
      course.classId ?? "",
      course.note ?? "",
      course.code ?? "",
    ].join("\u0000")
    const list = groups.get(key)
    if (list) {
      list.push({ index, course })
    } else {
      groups.set(key, [{ index, course }])
    }
  })

  const mergedWithIndex: IndexedCourse[] = []
  for (const group of groups.values()) {
    const sorted = [...group].sort(
      (a, b) => a.course.startSection - b.course.startSection || a.course.endSection - b.course.endSection
    )
    let current: IndexedCourse = sorted[0]
    for (let i = 1; i < sorted.length; i += 1) {
      const next = sorted[i]
      if (
        current.course.endSection + 1 === next.course.startSection &&
        !mealBreaks.has(current.course.endSection)
      ) {
        current = {
          index: Math.min(current.index, next.index),
          course: {
            ...current.course,
            endSection: Math.max(current.course.endSection, next.course.endSection),
            raw: combineMergedRaw(current.course.raw, next.course.raw),
          },
        }
      } else {
        mergedWithIndex.push(current)
        current = next
      }
    }
    mergedWithIndex.push(current)
  }

  mergedWithIndex.sort((a, b) => a.index - b.index)
  return mergedWithIndex.map((item) => item.course)
}

export function mapScheduleRows(rows: readonly JnmcScheduleRow[], filterWeek?: number): Course[] {
  interface ScheduleBucket {
    name: string
    weekDay: number
    startSection: number
    endSection: number
    weekList: number[]
    classId: string
    classType: string
    rows: JnmcScheduleRow[]
  }

  const buckets = new Map<string, ScheduleBucket>()

  for (const row of rows) {
    const weekDay = Number.parseInt(String(row.xq ?? "0"), 10)
    if (Number.isNaN(weekDay) || weekDay < 1 || weekDay > 7) continue

    const weekList = parseWeekList(row.zc)
    if (filterWeek !== undefined && weekList.length > 0 && !weekList.includes(filterWeek)) {
      continue
    }

    const { startSection, endSection } = parseSectionRange(row.jcdm)
    const name = row.kcmc?.trim() || "未命名课程"
    const classId = row.jxbmc?.trim() || ""
    const classType = row.jxhjmc?.trim() || ""
    const weekKey = weekList.length > 0 ? weekList.join(",") : (row.zc?.trim() ?? "")
    const key = [name, weekDay, startSection, endSection, weekKey, classType, classId].join("\u0000")

    const existing = buckets.get(key)
    if (existing) {
      existing.rows.push(row)
    } else {
      buckets.set(key, {
        name,
        weekDay,
        startSection,
        endSection,
        weekList,
        classId,
        classType,
        rows: [row],
      })
    }
  }

  const stageACourses: Course[] = []

  for (const bucket of buckets.values()) {
    const bucketRows = bucket.rows
    const teachers = uniqueNonEmpty(bucketRows.map((r) => r.teaxms))
    const classrooms = uniqueNonEmpty(bucketRows.map((r) => r.jxcdmc))
    const code = uniqueNonEmpty(bucketRows.map((r) => r.kcbh))[0]
    const weeks = uniqueNonEmpty(bucketRows.map((r) => r.zc))[0]

    const hasGroup = bucketRows.some((r) => Boolean(r.flfzmc?.trim()))
    let groupNote = ""
    if (hasGroup) {
      if (bucketRows.length === 1) {
        groupNote = bucketRows[0].flfzmc?.trim() ?? ""
      } else {
        const groupParts = uniqueNonEmpty(
          bucketRows.map((r) => {
            const group = r.flfzmc?.trim()
            if (!group) return undefined
            const teacher = r.teaxms?.trim()
            const room = r.jxcdmc?.trim()
            if (classrooms.length > 1 && room) {
              return `${group}: ${teacher || "未指定教师"} (${room})`
            }
            return teacher ? `${group}: ${teacher}` : group
          })
        )
        groupNote = groupParts.join(" / ")
      }
    }

    const contentNotes = uniqueNonEmpty(
      bucketRows.flatMap((r) => [r.sknrjj, r.bzsm])
    )
    const noteParts = [groupNote, ...contentNotes].filter(Boolean)

    const raw: Record<string, unknown> =
      bucketRows.length === 1
        ? (bucketRows[0] as unknown as Record<string, unknown>)
        : {
            ...(bucketRows[0] as unknown as Record<string, unknown>),
            mergedRows: bucketRows,
          }

    stageACourses.push({
      name: bucket.name,
      ...(code ? { code } : {}),
      ...(teachers.length > 0 ? { teacher: teachers.join(" / ") } : {}),
      ...(classrooms.length > 0 ? { classroom: classrooms.join(" / ") } : {}),
      weekDay: bucket.weekDay,
      startSection: bucket.startSection,
      endSection: bucket.endSection,
      ...(weeks ? { weeks } : {}),
      ...(bucket.weekList.length > 0 ? { weekList: bucket.weekList } : {}),
      ...(bucket.classId ? { classId: bucket.classId } : {}),
      ...(bucket.classType ? { classType: bucket.classType } : {}),
      ...(noteParts.length > 0 ? { note: noteParts.join(" · ") } : {}),
      raw,
    })
  }

  return mergeAdjacentCourses(stageACourses)
}

function isPassingGrade(scoreText?: string): boolean {
  if (!scoreText) return true
  const trimmed = scoreText.trim()
  const numeric = Number.parseFloat(trimmed)
  if (!Number.isNaN(numeric)) {
    return numeric >= 60
  }
  return !["不及格", "不通过", "不合格", "缺考", "作弊", "F"].some((flag) => trimmed.includes(flag))
}

export function mapGradeRows(rows: readonly JnmcGradeRow[]): Grade[] {
  return rows.map((row) => {
    const score = row.zcj !== undefined && row.zcj !== null ? String(row.zcj).trim() : undefined
    const numericScore = score !== undefined ? Number.parseFloat(score) : Number.NaN
    const gradePoint = row.cjjd !== undefined && row.cjjd !== null ? String(row.cjjd).trim() : undefined
    const numericGradePoint = gradePoint !== undefined ? Number.parseFloat(gradePoint) : Number.NaN
    const credit = row.xf !== undefined && row.xf !== null ? String(row.xf).trim() : undefined
    const numericCredit = credit !== undefined ? Number.parseFloat(credit) : Number.NaN
    const studyMode = row.xdfsmc?.trim()

    return {
      courseName: row.kcmc?.trim() || "未命名课程",
      ...(row.kcbh ? { courseCode: row.kcbh.trim() } : {}),
      ...(score !== undefined ? { score } : {}),
      ...(!Number.isNaN(numericScore) ? { numericScore } : {}),
      ...(gradePoint !== undefined ? { gradePoint } : {}),
      ...(!Number.isNaN(numericGradePoint) ? { numericGradePoint } : {}),
      ...(credit !== undefined ? { credit } : {}),
      ...(!Number.isNaN(numericCredit) ? { numericCredit } : {}),
      ...(row.zxs !== undefined ? { hours: String(row.zxs).trim() } : {}),
      ...(row.xnxqmc ? { semester: row.xnxqmc.trim() } : {}),
      ...(row.kcdlmc ? { courseType: row.kcdlmc.trim() } : {}),
      ...(row.kcflmc ? { courseCategory: row.kcflmc.trim() } : {}),
      ...(row.ksxzmc ? { examType: row.ksxzmc.trim() } : {}),
      ...(studyMode ? { studyMode } : {}),
      isMajor: studyMode ? studyMode.includes("必修") : false,
      isPass: isPassingGrade(score),
      isValid: row.isactive === undefined ? true : String(row.isactive) === "1",
      isDegreeCourse: false,
      metadata: row as unknown as Record<string, unknown>,
    }
  })
}

function normalizeTimePart(t: string): string {
  const parts = t.trim().split(":")
  if (parts.length === 2) return `${parts[0].padStart(2, "0")}:${parts[1].padStart(2, "0")}:00`
  if (parts.length >= 3) {
    return `${parts[0].padStart(2, "0")}:${parts[1].padStart(2, "0")}:${parts[2].padStart(2, "0")}`
  }
  return "00:00:00"
}

export function mapExamRows(rows: readonly JnmcExamRow[], now: Date = new Date()): Exam[] {
  return rows.map((row) => {
    const dateStr = row.ksrq?.trim()
    const timeStr = row.kssj?.trim()
    let startAt: string | undefined
    let endAt: string | undefined
    let startTimestamp: number | undefined
    let endTimestamp: number | undefined
    let status: ExamStatus = "unknown"

    if (dateStr && timeStr) {
      const range = timeStr.split(/--|-|~/).map((s) => s.trim()).filter(Boolean)
      if (range.length >= 1) {
        startAt = `${dateStr}T${normalizeTimePart(range[0])}`
        const ts = Date.parse(`${startAt}+08:00`)
        if (!Number.isNaN(ts)) startTimestamp = ts
      }
      if (range.length >= 2) {
        endAt = `${dateStr}T${normalizeTimePart(range[1])}`
        const ts = Date.parse(`${endAt}+08:00`)
        if (!Number.isNaN(ts)) endTimestamp = ts
      }
      if (endTimestamp !== undefined) {
        status = now.getTime() > endTimestamp ? "completed" : "upcoming"
      } else if (startTimestamp !== undefined) {
        status = now.getTime() > startTimestamp ? "completed" : "upcoming"
      }
    }

    const locationParts = [row.xqmc?.trim(), row.kscdmc?.trim()].filter(Boolean)
    const timeText = [dateStr, timeStr].filter(Boolean).join(" ")

    return {
      name: row.kcmc?.trim() || "未命名考试",
      ...(row.ksaplxmc || row.kslbmc
        ? { examName: [row.ksaplxmc?.trim(), row.kslbmc?.trim()].filter(Boolean).join(" · ") }
        : {}),
      ...(startAt ? { startAt } : {}),
      ...(endAt ? { endAt } : {}),
      ...(startTimestamp !== undefined ? { startTimestamp } : {}),
      ...(endTimestamp !== undefined ? { endTimestamp } : {}),
      status,
      ...(timeText ? { timeText } : {}),
      ...(locationParts.length > 0 ? { examLocation: locationParts.join(" ") } : {}),
      ...(row.zwh !== undefined && row.zwh !== null && String(row.zwh).trim() !== ""
        ? { seatNumber: String(row.zwh).trim() }
        : {}),
      raw: row as unknown as Record<string, unknown>,
    }
  })
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function extractTableValueByLabel(html: string, labels: readonly string[]): string | undefined {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const re = new RegExp(`<t[hd][^>]*>\\s*${escaped}\\s*[：:]?\\s*</t[hd]>\\s*<td[^>]*>([\\s\\S]*?)</td>`, "i")
    const match = re.exec(html)
    if (match?.[1]) {
      const valueMatch = /value\s*=\s*["']([^"']*)["']/i.exec(match[1])
      if (valueMatch?.[1]?.trim()) return valueMatch[1].trim()
      const selectedMatch = /<option[^>]*selected[^>]*>([\s\S]*?)<\/option>/i.exec(match[1])
      if (selectedMatch?.[1]?.trim()) return stripHtmlTags(selectedMatch[1])
      const text = stripHtmlTags(match[1])
      if (text) return text
    }
  }
  return undefined
}

function extractInputValueByName(html: string, name: string): string | undefined {
  const re = new RegExp(`<input[^>]*name\\s*=\\s*["']${name}["'][^>]*>`, "i")
  const tag = re.exec(html)?.[0]
  if (!tag) return undefined
  const val = /value\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1]?.trim()
  return val || undefined
}

export function parseStudentInfoHtml(html: string, fallbackStudentId = ""): StudentInfo {
  const studentId =
    extractTableValueByLabel(html, ["学号"]) ||
    extractInputValueByName(html, "xsbh") ||
    fallbackStudentId
  const name =
    extractTableValueByLabel(html, ["姓名"]) ||
    extractInputValueByName(html, "xsxm") ||
    studentId

  return {
    name,
    studentId,
    ...(extractTableValueByLabel(html, ["性别"]) ? { gender: extractTableValueByLabel(html, ["性别"]) } : {}),
    ...(extractTableValueByLabel(html, ["民族"]) ? { nation: extractTableValueByLabel(html, ["民族"]) } : {}),
    ...(extractTableValueByLabel(html, ["院系名称", "院系", "学院"])
      ? { department: extractTableValueByLabel(html, ["院系名称", "院系", "学院"]) }
      : {}),
    ...(extractTableValueByLabel(html, ["专业名称", "专业"])
      ? { major: extractTableValueByLabel(html, ["专业名称", "专业"]) }
      : {}),
    ...(extractTableValueByLabel(html, ["班级名称", "班级"])
      ? { className: extractTableValueByLabel(html, ["班级名称", "班级"]) }
      : {}),
    ...(extractTableValueByLabel(html, ["所在年级", "年级"])
      ? { gradeLevel: extractTableValueByLabel(html, ["所在年级", "年级"]) }
      : {}),
    ...(extractInputValueByName(html, "rxrq") || extractTableValueByLabel(html, ["入学日期", "入学年份"])
      ? {
          enrollmentDate:
            extractInputValueByName(html, "rxrq") || extractTableValueByLabel(html, ["入学日期", "入学年份"]),
        }
      : {}),
    ...(extractTableValueByLabel(html, ["毕业日期", "预计毕业日期"])
      ? { expectedGraduation: extractTableValueByLabel(html, ["毕业日期", "预计毕业日期"]) }
      : {}),
    ...(extractTableValueByLabel(html, ["培养层次"])
      ? { educationLevel: extractTableValueByLabel(html, ["培养层次"]) }
      : {}),
    ...(extractTableValueByLabel(html, ["所在校区", "校区"])
      ? { campus: extractTableValueByLabel(html, ["所在校区", "校区"]) }
      : {}),
    ...(extractTableValueByLabel(html, ["学籍状态", "学生状态"])
      ? { studentStatus: extractTableValueByLabel(html, ["学籍状态", "学生状态"]) }
      : {}),
    ...(extractTableValueByLabel(html, ["学制"])
      ? { studyDuration: extractTableValueByLabel(html, ["学制"]) }
      : {}),
    ...(extractTableValueByLabel(html, ["外语语种"])
      ? { foreignLanguage: extractTableValueByLabel(html, ["外语语种"]) }
      : {}),
  }
}

export interface SchedulePageMeta {
  readonly semesterCode?: string
  readonly currentWeek?: number
  readonly totalWeeks: number
}

function extractSelectBlock(html: string, idOrName: string): string | null {
  const re = new RegExp(
    `<select[^>]*(?:id|name)\\s*=\\s*["']${idOrName}["'][^>]*>([\\s\\S]*?)</select>`,
    "i"
  )
  return re.exec(html)?.[1] ?? null
}

function extractSelectedOptionValue(selectInnerHtml: string): string | undefined {
  const optionRe = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi
  let match: RegExpExecArray | null
  while ((match = optionRe.exec(selectInnerHtml)) !== null) {
    const attrs = match[1] ?? ""
    if (/\bselected\b/i.test(attrs)) {
      const valMatch = /\bvalue\s*=\s*["']([^"']*)["']/i.exec(attrs)
      const val = valMatch?.[1]?.trim()
      if (val) return val
    }
  }
  return undefined
}

export function parseSchedulePageMeta(html: string): SchedulePageMeta {
  const semesterBlock = extractSelectBlock(html, "xnxqdm")
  const weekBlock = extractSelectBlock(html, "zc")

  const semesterCode = semesterBlock ? extractSelectedOptionValue(semesterBlock) : undefined
  const selectedWeekRaw = weekBlock ? extractSelectedOptionValue(weekBlock) : undefined
  const currentWeekParsed = selectedWeekRaw ? Number.parseInt(selectedWeekRaw, 10) : Number.NaN

  let totalWeeks = 20
  if (weekBlock) {
    const optionRe = /<option\b[^>]*\bvalue\s*=\s*["'](\d+)["'][^>]*>/gi
    let maxWeek = 0
    let match: RegExpExecArray | null
    while ((match = optionRe.exec(weekBlock)) !== null) {
      const w = Number.parseInt(match[1], 10)
      if (!Number.isNaN(w) && w > maxWeek) maxWeek = w
    }
    if (maxWeek > 0) totalWeeks = maxWeek
  }

  return {
    ...(semesterCode ? { semesterCode } : {}),
    ...(!Number.isNaN(currentWeekParsed) && currentWeekParsed > 0
      ? { currentWeek: currentWeekParsed }
      : {}),
    totalWeeks,
  }
}

export interface WeekCalendarDates {
  readonly weekStartDate?: string
  readonly weekEndDate?: string
  readonly weekDates: string[]
}

export function parseWeekCalendarDates(payload: unknown): WeekCalendarDates {
  const rawDates = Array.isArray(payload) && Array.isArray(payload[1]) ? payload[1] : []
  const items: Array<{ weekday: number; date: string }> = []

  for (const entry of rawDates) {
    if (!entry || typeof entry !== "object") continue
    const rec = entry as Record<string, unknown>
    const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(String(rec.rq ?? ""))
    if (!dateMatch) continue
    const weekday = Number.parseInt(String(rec.xqmc ?? "0"), 10)
    items.push({
      weekday: Number.isNaN(weekday) ? 99 : weekday,
      date: dateMatch[1],
    })
  }

  items.sort((a, b) => a.weekday - b.weekday || a.date.localeCompare(b.date))
  const weekDates = items.map((item) => item.date)
  return {
    ...(weekDates[0] ? { weekStartDate: weekDates[0] } : {}),
    ...(weekDates[weekDates.length - 1] ? { weekEndDate: weekDates[weekDates.length - 1] } : {}),
    weekDates,
  }
}

function formatYmdUtc(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, "0")
  const d = String(date.getUTCDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function parseYmdUtc(ymd: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim())
  if (!match) return null
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
}

function addDaysUtc(date: Date, days: number): Date {
  const next = new Date(date.getTime())
  next.setUTCDate(next.getUTCDate() + days)
  return next
}

export function getShanghaiTodayYmd(now: Date = new Date()): string {
  const shanghaiMs = now.getTime() + 8 * 60 * 60 * 1000
  return formatYmdUtc(new Date(shanghaiMs))
}

export function buildCurrentWeekFromCalendar(
  calendar: TermCalendar,
  targetDateYmd?: string,
  fallbackWeek = 1
): CurrentWeek {
  const dateStr = targetDateYmd || getShanghaiTodayYmd()
  const target = parseYmdUtc(dateStr) ?? new Date()
  const jsDay = target.getUTCDay()
  const weekday = jsDay === 0 ? 7 : jsDay
  const weekStart = addDaysUtc(target, -(weekday - 1))
  const weekDates = Array.from({ length: 7 }, (_, i) => formatYmdUtc(addDaysUtc(weekStart, i)))

  let week = fallbackWeek
  if (calendar.startDate) {
    const start = parseYmdUtc(calendar.startDate)
    if (start) {
      const diffDays = Math.floor((target.getTime() - start.getTime()) / (24 * 60 * 60 * 1000))
      const computed = Math.floor(diffDays / 7) + 1
      week = Math.max(1, Math.min(calendar.totalWeeks, computed))
    }
  }

  return {
    week,
    weekday,
    ...(calendar.semester ? { semester: calendar.semester } : {}),
    date: dateStr,
    weekStartDate: weekDates[0],
    weekEndDate: weekDates[6],
    weekDates,
  }
}

function roundTo(val: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(val * factor) / factor
}

export function computeGpaStats(grades: readonly Grade[]): GPAStats {
  const validGrades = grades.filter((g) => g.isValid)

  let requiredCreditEarned = 0
  let electiveCreditEarned = 0
  let requiredCreditFailed = 0

  let gpaCreditSum = 0
  let gpaWeightedSum = 0

  let scoreCreditSum = 0
  let scoreWeightedSum = 0

  let scoreCount = 0
  let scoreSum = 0

  for (const g of validGrades) {
    const credit = typeof g.numericCredit === "number" && !Number.isNaN(g.numericCredit) ? g.numericCredit : 0
    if (credit > 0) {
      if (g.isPass) {
        if (g.isMajor) requiredCreditEarned += credit
        else electiveCreditEarned += credit
      } else if (g.isMajor) {
        requiredCreditFailed += credit
      }
    }

    if (
      credit > 0 &&
      typeof g.numericGradePoint === "number" &&
      !Number.isNaN(g.numericGradePoint)
    ) {
      gpaCreditSum += credit
      gpaWeightedSum += credit * g.numericGradePoint
    }

    if (typeof g.numericScore === "number" && !Number.isNaN(g.numericScore)) {
      scoreSum += g.numericScore
      scoreCount += 1
      if (credit > 0) {
        scoreCreditSum += credit
        scoreWeightedSum += credit * g.numericScore
      }
    }
  }

  const gpa = gpaCreditSum > 0 ? roundTo(gpaWeightedSum / gpaCreditSum, 2) : undefined
  const weightedAvg = scoreCreditSum > 0 ? roundTo(scoreWeightedSum / scoreCreditSum, 2) : undefined
  const arithmeticAvg = scoreCount > 0 ? roundTo(scoreSum / scoreCount, 2) : undefined

  const reqEarned = roundTo(requiredCreditEarned, 2)
  const elecEarned = roundTo(electiveCreditEarned, 2)
  const reqFailed = roundTo(requiredCreditFailed, 2)

  return {
    requiredCreditEarned: String(reqEarned),
    numericRequiredCreditEarned: reqEarned,
    electiveCreditEarned: String(elecEarned),
    numericElectiveCreditEarned: elecEarned,
    requiredCreditFailed: String(reqFailed),
    numericRequiredCreditFailed: reqFailed,
    ...(gpa !== undefined
      ? {
          gpaInitial: gpa.toFixed(2),
          numericGpaInitial: gpa,
          gpaHighest: gpa.toFixed(2),
          numericGpaHighest: gpa,
        }
      : {}),
    ...(weightedAvg !== undefined
      ? {
          weightedAvg: weightedAvg.toFixed(2),
          numericWeightedAvg: weightedAvg,
        }
      : {}),
    ...(arithmeticAvg !== undefined
      ? {
          arithmeticAvg: arithmeticAvg.toFixed(2),
          numericArithmeticAvg: arithmeticAvg,
        }
      : {}),
  }
}

export interface JnmcPersonalPlanRow {
  jxjhdm?: string
  jxjhbh?: string
  nd?: string
  jhlxdm?: string
  jhlxmc?: string
  sydx?: string
  jhfxdm?: string
  jhfxmc?: string
  bz?: string
}

export interface JnmcTrainingPlanCourseRow {
  rwdm?: string
  jkcdm?: string
  jxdfsdm?: string
  jxdcd?: string | number
  xnxqdm1?: string
  jxnxqmc?: string
  jkcmc?: string
  jkcbh?: string
  jzxs?: string | number
  jxf?: string | number
  jxdfsmc?: string
  jkcdlmc?: string
  jkcflmc?: string
  jhfxmc?: string
  zyfxmc?: string
  zyfxdm?: string
  jhfxdm?: string
  cjdm?: string
  ckcdm?: string
  cxnxqmc?: string
  ckcmc?: string
  ckcbh?: string
  czxs?: string | number
  cxf?: string | number
  zcj?: string | number
  djcj?: string
  ckcdldm?: string
  cxdfsdm?: string
  cxdfsmc?: string
  ckcdlmc?: string
  ckcflmc?: string
}

export interface JnmcAcademicWarningRow {
  yjdm?: string
  xnxqmc?: string
  xsbh?: string
  xsxm?: string
  bjmc?: string
  yjlxmc?: string
  yjxx?: string
  shztmc?: string
}

export function selectPrimaryPersonalPlan(
  rows: readonly JnmcPersonalPlanRow[]
): JnmcPersonalPlanRow | undefined {
  return rows.find((r) => String(r.jhlxdm ?? "").trim() === "01") ?? rows[0]
}

export function mapTrainingPlanRows(rows: readonly JnmcTrainingPlanCourseRow[]): TrainingPlan[] {
  const result: TrainingPlan[] = []
  for (const row of rows) {
    const courseName = row.jkcmc?.trim()
    if (!courseName) continue

    const required =
      String(row.jxdcd ?? "").trim() === "1" || (row.jxdfsmc?.includes("必修") ?? false)
    const credit =
      row.jxf !== undefined && row.jxf !== null && String(row.jxf).trim() !== ""
        ? String(row.jxf).trim()
        : undefined
    const term =
      row.jxnxqmc?.trim() || (row.xnxqdm1?.trim() ? formatSemesterDisplay(row.xnxqdm1) : undefined)
    const groupParts = [row.jkcflmc?.trim(), row.jhfxmc?.trim(), row.zyfxmc?.trim()].filter(Boolean)
    const courseGroup = groupParts.length > 0 ? groupParts.join(" · ") : undefined

    result.push({
      courseName,
      ...(row.jkcbh?.trim() ? { courseCode: row.jkcbh.trim() } : {}),
      ...(credit ? { credit } : {}),
      ...(row.jkcdlmc?.trim() ? { courseType: row.jkcdlmc.trim() } : {}),
      required,
      ...(term ? { term } : {}),
      ...(courseGroup ? { courseGroup } : {}),
    })
  }
  return result
}

export function parseInnovationCreditsFromAuditHtml(html?: string): number {
  if (!html) return 0
  const match = /\bvar\s+cxxf\s*=\s*([0-9]+(?:\.[0-9]+)?)/i.exec(html)
  if (!match?.[1]) return 0
  const val = Number.parseFloat(match[1])
  return Number.isNaN(val) ? 0 : val
}

function parseNumericField(val: string | number | undefined): number {
  if (val === undefined || val === null) return Number.NaN
  return Number.parseFloat(String(val).trim())
}

export function computeAcademicCompletion(
  plan: JnmcPersonalPlanRow | undefined,
  rows: readonly JnmcTrainingPlanCourseRow[],
  auditHtml?: string
): AcademicCompletion {
  let totalRequired = 0
  let completedRequired = 0
  let completedPlanElective = 0
  let completedGeneralElective = 0

  for (const row of rows) {
    const planCredit = parseNumericField(row.jxf)
    const planHours = parseNumericField(row.jzxs)
    const earnedCredit = parseNumericField(row.cxf)
    const earnedHours = parseNumericField(row.czxs)
    const score = parseNumericField(row.zcj)
    const isRequired =
      String(row.jxdcd ?? "").trim() === "1" || (row.jxdfsmc?.includes("必修") ?? false)

    if (row.jkcmc?.trim() && isRequired && !Number.isNaN(planCredit) && planCredit > 0) {
      totalRequired += planCredit
    }

    if (
      String(row.ckcdldm ?? "").trim() === "05" &&
      !Number.isNaN(score) &&
      score >= 60 &&
      !Number.isNaN(earnedCredit) &&
      earnedCredit > 0
    ) {
      completedGeneralElective += earnedCredit
    }

    const planCode = row.jkcdm?.trim()
    const earnedCode = row.ckcdm?.trim()
    const isCompleted =
      Boolean(planCode) &&
      planCode === earnedCode &&
      !Number.isNaN(score) &&
      score >= 60 &&
      !Number.isNaN(planCredit) &&
      !Number.isNaN(earnedCredit) &&
      earnedCredit >= planCredit &&
      (Number.isNaN(planHours) || (!Number.isNaN(earnedHours) && earnedHours >= planHours))

    if (isCompleted) {
      if (isRequired) {
        completedRequired += planCredit
      } else {
        completedPlanElective += planCredit
      }
    }
  }

  const innovationCredits = parseInnovationCreditsFromAuditHtml(auditHtml)
  const numericTotalRequired = roundTo(totalRequired, 2)
  const numericElective = roundTo(completedPlanElective + completedGeneralElective, 2)
  const numericCompleted = roundTo(completedRequired + numericElective + innovationCredits, 2)

  const planNameParts = [
    plan?.nd?.trim() ? `${plan.nd.trim()}级` : "",
    plan?.sydx?.trim() ?? "",
    plan?.jhlxmc?.trim() ?? "",
  ].filter(Boolean)
  const planName = planNameParts.length > 0 ? planNameParts.join(" ") : undefined

  return {
    ...(planName ? { planName } : {}),
    totalRequired: String(numericTotalRequired),
    numericTotalRequired,
    completed: String(numericCompleted),
    numericCompleted,
    elective: String(numericElective),
    numericElective,
    passed: numericTotalRequired > 0 && completedRequired >= numericTotalRequired,
  }
}

export function mapAcademicWarningRows(
  rows: readonly JnmcAcademicWarningRow[]
): AcademicWarning[] {
  return rows.map((row) => ({
    warningType: row.yjlxmc?.trim() || "学籍预警",
    warningLevel: row.shztmc?.trim() || "未申请",
    ...(row.yjxx?.trim() ? { description: row.yjxx.trim() } : {}),
    ...(row.xnxqmc?.trim() ? { term: row.xnxqmc.trim() } : {}),
  }))
}

export interface JnmcCourseTaskRow {
  kcmc?: string
  kcbh?: string
  teaxm?: string
  xf?: string | number
  jhxs?: string | number
  kkxs?: string | number
  kcdlmc?: string
  kcflmc?: string
  xdfsmc?: string
  xzfsmc?: string
  xmmc?: string
  jxbmc?: string
  jxbdm?: string
  kcrwdm?: string
  xid?: string
}

const ONLINE_PLATFORM_RE = /智慧树|超星|慕课|尔雅|网课|在线|学堂在线|MOOC/i

export function mapUnscheduledCourseTasks(
  taskRows: readonly JnmcCourseTaskRow[],
  scheduledRows: readonly JnmcScheduleRow[],
  courseCategory?: string
): Course[] {
  const scheduledNames = new Set(
    scheduledRows.map((r) => r.kcmc?.trim()).filter((v): v is string => Boolean(v))
  )
  const scheduledCodes = new Set(
    scheduledRows.map((r) => r.kcbh?.trim()).filter((v): v is string => Boolean(v))
  )
  const categoryFilter = courseCategory?.trim().toLowerCase() ?? ""

  const result: Course[] = []
  for (const row of taskRows) {
    const name = row.kcmc?.trim()
    if (!name) continue
    const code = row.kcbh?.trim()
    if (scheduledNames.has(name) || (code && scheduledCodes.has(code))) {
      continue
    }

    if (categoryFilter) {
      const matchesCategory = [row.kcdlmc, row.kcflmc, row.xdfsmc].some((v) =>
        v?.trim().toLowerCase().includes(categoryFilter)
      )
      if (!matchesCategory) continue
    }

    const isOnline =
      Boolean(code && code.toUpperCase().startsWith("WL")) ||
      ONLINE_PLATFORM_RE.test(row.xmmc ?? "")
    const courseType = row.kcdlmc?.trim() || row.xdfsmc?.trim()
    const noteParts = uniqueNonEmpty([row.xmmc, row.kcflmc, row.xdfsmc])
    const scheduleId = row.kcrwdm?.trim() || row.xid?.trim()
    const credit =
      row.xf !== undefined && row.xf !== null && String(row.xf).trim() !== ""
        ? String(row.xf).trim()
        : undefined

    result.push({
      name,
      ...(code ? { code } : {}),
      ...(row.teaxm?.trim() ? { teacher: row.teaxm.trim() } : {}),
      weekDay: 0,
      startSection: 0,
      endSection: 0,
      ...(credit ? { credit } : {}),
      ...(courseType ? { courseType } : {}),
      ...(row.jxbmc?.trim() ? { classId: row.jxbmc.trim() } : {}),
      ...(scheduleId ? { scheduleId } : {}),
      deliveryMode: isOnline ? "online" : "in_person",
      ...(noteParts.length > 0 ? { note: noteParts.join(" · ") } : {}),
      raw: row as unknown as Record<string, unknown>,
    })
  }
  return result
}

function filterGradesForAnalytics(
  grades: readonly Grade[],
  options?: GradeAnalyticsQueryOptions
): number[] {
  const semesterCode = normalizeSemesterCode(options?.semester)
  const courseCode = options?.courseCode?.trim()
  const scores: number[] = []
  for (const g of grades) {
    if (!g.isValid) continue
    if (semesterCode && normalizeSemesterCode(g.semester) !== semesterCode) continue
    if (courseCode && g.courseCode?.trim() !== courseCode) continue
    if (typeof g.numericScore === "number" && !Number.isNaN(g.numericScore)) {
      scores.push(g.numericScore)
    }
  }
  return scores
}

export function computeGradeStatistics(
  grades: readonly Grade[],
  options?: GradeAnalyticsQueryOptions
): GradeStatistics {
  const scores = filterGradesForAnalytics(grades, options)
  const scope = options?.semester ? "semester" : "all"

  if (scores.length === 0) {
    return {
      scope,
      ...(options?.semester ? { semester: options.semester } : {}),
      ...(options?.courseCode ? { courseCode: options.courseCode } : {}),
      highestScore: 0,
      lowestScore: 0,
      averageScore: 0,
    }
  }

  let highest = scores[0]
  let lowest = scores[0]
  let sum = 0
  for (const s of scores) {
    if (s > highest) highest = s
    if (s < lowest) lowest = s
    sum += s
  }

  return {
    scope,
    ...(options?.semester ? { semester: options.semester } : {}),
    ...(options?.courseCode ? { courseCode: options.courseCode } : {}),
    highestScore: roundTo(highest, 2),
    lowestScore: roundTo(lowest, 2),
    averageScore: roundTo(sum / scores.length, 2),
  }
}

export function computeGradeDistribution(
  grades: readonly Grade[],
  options?: GradeAnalyticsQueryOptions
): GradeDistribution[] {
  const scores = filterGradesForAnalytics(grades, options)
  const scope = options?.semester ? "semester" : "all"
  const bands = [
    { levelCode: "90-100", levelName: "优秀", min: 90, max: Number.POSITIVE_INFINITY, count: 0 },
    { levelCode: "80-89", levelName: "良好", min: 80, max: 90, count: 0 },
    { levelCode: "70-79", levelName: "中等", min: 70, max: 80, count: 0 },
    { levelCode: "60-69", levelName: "及格", min: 60, max: 70, count: 0 },
    { levelCode: "0-59", levelName: "不及格", min: Number.NEGATIVE_INFINITY, max: 60, count: 0 },
  ]

  for (const score of scores) {
    const band = bands.find((b) => score >= b.min && score < b.max)
    if (band) band.count += 1
  }

  return bands.map((b) => ({
    scope,
    ...(options?.semester ? { semester: options.semester } : {}),
    ...(options?.courseCode ? { courseCode: options.courseCode } : {}),
    levelCode: b.levelCode,
    levelName: b.levelName,
    count: b.count,
  }))
}

export interface JnmcCreditRow {
  sbxfdm?: string
  xnxqmc?: string
  xmlxmc?: string
  xmfl?: string
  dmmc?: string
  dj?: string
  sqxf?: string | number
  rdxf?: string | number
  zcj?: string | number
  xmsj?: string
  ztmc?: string
  shztdm?: string | number
  xsbh?: string
  xsxm?: string
  yxmc?: string
  zymc?: string
}

export interface JnmcSecondClassActivityRow {
  hdmc?: string
  mc?: string
  title?: string
  zbdw?: string
  organizer?: string
  hdlxmc?: string
  category?: string
  hdsj?: string
  hdnr?: string
  bz?: string
}

function getCreditItemName(row: JnmcCreditRow): string {
  return row.dmmc?.trim() || row.xmlxmc?.trim() || row.xmfl?.trim() || "创新学分项目"
}

function filterCreditRows(
  rows: readonly JnmcCreditRow[],
  options?: CreditQueryOptions
): JnmcCreditRow[] {
  const batchId = options?.batchId?.trim()
  const itemKeyword = options?.itemName?.trim().toLowerCase()
  return rows.filter((row) => {
    if (batchId && row.xnxqmc?.trim() !== batchId) return false
    if (itemKeyword && !getCreditItemName(row).toLowerCase().includes(itemKeyword)) return false
    return true
  })
}

export function mapCreditBatches(rows: readonly JnmcCreditRow[]): CreditBatch[] {
  const seen = new Set<string>()
  const batches: CreditBatch[] = []
  for (const row of rows) {
    const term = row.xnxqmc?.trim()
    if (!term || seen.has(term)) continue
    seen.add(term)
    batches.push({ batchId: term, name: term })
  }
  batches.sort((a, b) => b.batchId.localeCompare(a.batchId))
  return batches
}

export function mapCreditDeclarations(
  rows: readonly JnmcCreditRow[],
  options?: CreditQueryOptions
): CreditDeclaration[] {
  return filterCreditRows(rows, options).map((row) => {
    const score = parseNumericField(row.sqxf)
    return {
      itemName: getCreditItemName(row),
      ...(row.xmlxmc?.trim() ? { categoryMajor: row.xmlxmc.trim() } : {}),
      ...(row.xmfl?.trim() ? { categoryMinor: row.xmfl.trim() } : {}),
      ...(row.dj?.trim() ? { awardLevel: row.dj.trim() } : {}),
      ...(!Number.isNaN(score) ? { score } : {}),
      ...(row.xnxqmc?.trim() ? { batch: row.xnxqmc.trim() } : {}),
      ...(row.ztmc?.trim() ? { status: row.ztmc.trim() } : {}),
      raw: row as unknown as Record<string, unknown>,
    }
  })
}

export function mapCreditRecords(
  rows: readonly JnmcCreditRow[],
  options?: CreditQueryOptions
): CreditRecord[] {
  return filterCreditRows(rows, options).map((row) => {
    const referenceScore = parseNumericField(row.sqxf)
    const actualScore = parseNumericField(row.rdxf)
    const grade =
      row.zcj !== undefined && row.zcj !== null && String(row.zcj).trim() !== ""
        ? String(row.zcj).trim()
        : undefined
    return {
      itemName: getCreditItemName(row),
      ...(row.xmsj?.trim() ? { year: row.xmsj.trim() } : {}),
      ...(row.xmlxmc?.trim() ? { categoryMajor: row.xmlxmc.trim() } : {}),
      ...(row.xmfl?.trim() ? { categoryMinor: row.xmfl.trim() } : {}),
      ...(row.dj?.trim() ? { awardLevel: row.dj.trim() } : {}),
      ...(!Number.isNaN(referenceScore) ? { referenceScore } : {}),
      ...(!Number.isNaN(actualScore) ? { actualScore } : {}),
      ...(grade ? { grade } : {}),
      ...(row.xnxqmc?.trim() ? { batch: row.xnxqmc.trim() } : {}),
      ...(row.ztmc?.trim() ? { status: row.ztmc.trim() } : {}),
      raw: row as unknown as Record<string, unknown>,
    }
  })
}

export function computeCreditSummary(rows: readonly JnmcCreditRow[]): CreditSummary {
  let totalCredits = 0
  for (const row of rows) {
    const actual = parseNumericField(row.rdxf)
    if (Number.isNaN(actual) || actual <= 0) continue
    const statusCode = row.shztdm !== undefined && row.shztdm !== null ? String(row.shztdm).trim() : ""
    const statusText = row.ztmc?.trim() ?? ""
    const hasStatus = Boolean(statusCode || statusText)
    const isApproved = !hasStatus || statusCode === "3" || statusText.includes("通过")
    if (isApproved) {
      totalCredits += actual
    }
  }

  const first = rows[0]
  return {
    ...(first?.xsbh?.trim() ? { studentId: first.xsbh.trim() } : {}),
    ...(first?.xsxm?.trim() ? { name: first.xsxm.trim() } : {}),
    ...(first?.yxmc?.trim() ? { department: first.yxmc.trim() } : {}),
    ...(first?.zymc?.trim() ? { major: first.zymc.trim() } : {}),
    totalCredits: roundTo(totalCredits, 2),
  }
}

export function mapSecondClassActivities(
  rows: readonly JnmcSecondClassActivityRow[]
): LibraryActivity[] {
  return rows.map((row) => {
    const name = row.hdmc?.trim() || row.mc?.trim() || row.title?.trim() || "第二课堂活动"
    const organizer = row.zbdw?.trim() || row.organizer?.trim()
    const category = row.hdlxmc?.trim() || row.category?.trim()
    const detail = [row.hdsj?.trim(), row.hdnr?.trim(), row.bz?.trim()].filter(Boolean).join(" · ")
    return {
      name,
      ...(organizer ? { organizer } : {}),
      ...(category ? { category } : {}),
      ...(detail ? { detail } : {}),
      raw: row as unknown as Record<string, unknown>,
    }
  })
}

export type JnmcEvaluationTypeCode = "qzpj" | "qmpj"

export const JNMC_EVALUATION_TYPE_NAMES: Record<JnmcEvaluationTypeCode, string> = {
  qzpj: "期中评价",
  qmpj: "期末评价",
}

export interface JnmcEvaluationRow {
  dm?: string
  dgksdm?: string
  kcrwdm?: string
  kcmc?: string
  teaxm?: string
  teabh?: string
  teadm?: string
  jxhjdm?: string
  jxhjmc?: string
  qsrq?: string
  jkrq?: string
  pjdm?: string | null
  xnxqdm?: string
  xnxqmc?: string
  xsdm?: string
}

export interface JnmcEvaluationViewItem {
  zbmc?: string
  dtjg?: string
}

export function mapEvaluationTasks(
  rows: readonly JnmcEvaluationRow[],
  evalType: JnmcEvaluationTypeCode
): EvaluationTask[] {
  const evalTypeName = JNMC_EVALUATION_TYPE_NAMES[evalType]
  return rows.map((row, index) => {
    const pjdm = row.pjdm?.trim() || undefined
    const dm = row.dm?.trim() || undefined
    const courseName = row.kcmc?.trim() || undefined
    const teacherName = row.teaxm?.trim() || undefined
    const name = [courseName, teacherName].filter(Boolean).join(" · ") || "未命名评教"
    const teacherId = row.teadm?.trim() || row.teabh?.trim() || undefined
    const term = row.xnxqdm?.trim()
      ? formatSemesterDisplay(row.xnxqdm)
      : row.xnxqmc?.trim() || undefined

    return {
      wid: pjdm || dm || `${evalType}-${index + 1}`,
      ...(pjdm ? { wjid: pjdm } : {}),
      name,
      ...(courseName ? { courseName } : {}),
      ...(teacherName ? { teacherName } : {}),
      ...(teacherId ? { teacherId } : {}),
      ...(term ? { term } : {}),
      ...(row.xnxqmc?.trim() ? { termName: row.xnxqmc.trim() } : {}),
      evalType,
      evalTypeName,
      ...(row.jxhjmc?.trim() ? { categoryName: row.jxhjmc.trim() } : {}),
      ...(row.qsrq?.trim() ? { startTime: row.qsrq.trim() } : {}),
      ...(row.jkrq?.trim() ? { endTime: row.jkrq.trim() } : {}),
      status: pjdm ? "ended" : "unknown",
      sequence: index + 1,
      ...((pjdm || dm) ? { groupNo: pjdm || dm } : {}),
      ...(dm ? { providerTaskId: dm } : {}),
    }
  })
}

export function mapEvaluationViewDetail(
  wjid: string,
  items: readonly JnmcEvaluationViewItem[]
): EvaluationDetail {
  return {
    wjid,
    questions: items.map((item, index) => {
      const answerText = item.dtjg?.trim() || ""
      const parsedScore = Number.parseFloat(answerText)
      const score = Number.isNaN(parsedScore) ? 0 : parsedScore
      return {
        tmid: String(index + 1),
        wjid,
        text: item.zbmc?.trim() || "",
        questionType: "single",
        maxScore: 100,
        order: index + 1,
        options: [
          {
            wid: `${index + 1}-1`,
            text: answerText,
            score,
            scoreRatio: score / 100,
          },
        ],
      }
    }),
  }
}
