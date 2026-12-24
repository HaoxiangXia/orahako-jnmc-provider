import type {
  AcademicScheduleRules,
  ClassPeriod,
  GradeLetter,
  ProviderGPAScale,
  ProviderGradeScale,
} from "@orahako/academic-sdk"

export const JNMC_PLUGIN_ID = "jnmc.provider"
export const JNMC_SCHOOL_ID = "jnmc"
export const JNMC_SCHOOL_NAME = "济宁医学院"
export const JNMC_BASE_URL = "http://210.44.16.13"

export const JNMC_ENDPOINTS = {
  welcome: `${JNMC_BASE_URL}/login!welcome.action`,
  captcha: `${JNMC_BASE_URL}/yzm`,
  login: `${JNMC_BASE_URL}/new/login`,
  logout: `${JNMC_BASE_URL}/login!logout.action`,
  schedulePage: `${JNMC_BASE_URL}/xsgrkbcx!getXsgrbkList.action`,
  scheduleWeekCalendar: `${JNMC_BASE_URL}/xsgrkbcx!getKbRq.action`,
  scheduleList: `${JNMC_BASE_URL}/xsgrkbcx!getDataList.action`,
  gradesList: `${JNMC_BASE_URL}/xskccjxx!getDataList.action`,
  gradeDetail: `${JNMC_BASE_URL}/xskccjxx!getDetail.action`,
  examsList: `${JNMC_BASE_URL}/xsksap!getDataList.action`,
  studentInfoPage: `${JNMC_BASE_URL}/xjkpxx!xjkpxx.action`,
  trainingPlanList: `${JNMC_BASE_URL}/xsjxjhxx!getDataList1.action`,
  trainingPlanAuditPage: `${JNMC_BASE_URL}/xsjxjhxx!xsxxjhMain.action`,
  trainingPlanCourses: `${JNMC_BASE_URL}/xsjxjhxx!getDataList.action`,
  academicWarningsList: `${JNMC_BASE_URL}/xsyjxx!getDataList.action`,
  courseTasksList: `${JNMC_BASE_URL}/xskktzd!getDataList.action`,
  creditRecordsList: `${JNMC_BASE_URL}/xscxxfxx!getDataList.action`,
  creditConversionList: `${JNMC_BASE_URL}/new/student/xfzh/getDataList`,
  secondClassActivities: `${JNMC_BASE_URL}/new/student/XsHdgl/getDateList`,
  evaluationPage: `${JNMC_BASE_URL}/new/student/teapj/pjList.page`,
  evaluationList: `${JNMC_BASE_URL}/new/student/teapj/pjDatas`,
  evaluationViewData: `${JNMC_BASE_URL}/new/student/teapj/viewPjData`,
} as const

export const JNMC_GPA_SCALE: ProviderGPAScale = {
  max: 5.0,
  bands: [
    { min: 4.5, letter: "A+" },
    { min: 4.0, letter: "A" },
    { min: 3.5, letter: "A-" },
    { min: 3.0, letter: "B+" },
    { min: 2.5, letter: "B" },
    { min: 2.0, letter: "B-" },
    { min: 1.5, letter: "C+" },
    { min: 1.0, letter: "C" },
    { min: 0, letter: "F" },
  ],
}

const VALID_GRADE_LETTERS = new Set<GradeLetter>([
  "A+",
  "A",
  "A-",
  "B+",
  "B",
  "B-",
  "C+",
  "C",
  "C-",
  "D+",
  "D",
  "F",
  "F-",
])

export const JNMC_GRADE_SCALE: ProviderGradeScale = {
  letterOfScore(score: number): GradeLetter {
    if (score >= 95) return "A+"
    if (score >= 90) return "A"
    if (score >= 85) return "A-"
    if (score >= 80) return "B+"
    if (score >= 75) return "B"
    if (score >= 70) return "B-"
    if (score >= 65) return "C+"
    if (score >= 60) return "C"
    return "F"
  },
  letterOfGradeLevel(gradeLevel?: string): GradeLetter | undefined {
    const trimmed = gradeLevel?.trim()
    if (!trimmed) return undefined
    const upper = trimmed.toUpperCase()
    if (VALID_GRADE_LETTERS.has(upper as GradeLetter)) {
      return upper as GradeLetter
    }
    if (trimmed.includes("不及格") || trimmed.includes("不合格") || trimmed.includes("不通过") || trimmed.includes("缺考") || trimmed.includes("作弊")) {
      return "F"
    }
    if (trimmed.includes("优")) return "A"
    if (trimmed.includes("良")) return "B+"
    if (trimmed.includes("中")) return "C+"
    if (trimmed.includes("及格") || trimmed.includes("合格") || trimmed.includes("通过")) {
      return "C"
    }
    return undefined
  },
}

export const JNMC_SCHEDULE_RULES: AcademicScheduleRules = {
  timeZone: "Asia/Shanghai",
  lunchAfter: 5,
  dinnerAfter: 10,
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((part) => Number.parseInt(part, 10))
  return (h || 0) * 60 + (m || 0)
}

const RAW_CLASS_PERIODS: ReadonlyArray<readonly [number, string, string]> = [
  [1, "08:00", "08:40"],
  [2, "08:50", "09:30"],
  [3, "09:50", "10:30"],
  [4, "10:40", "11:20"],
  [5, "11:30", "12:10"],
  [6, "14:00", "14:40"],
  [7, "14:50", "15:30"],
  [8, "15:50", "16:30"],
  [9, "16:40", "17:20"],
  [10, "17:30", "18:10"],
  [11, "19:00", "19:40"],
  [12, "19:50", "20:30"],
  [13, "20:50", "21:30"],
  [14, "21:40", "22:20"],
]

export const JNMC_CLASS_PERIODS: readonly ClassPeriod[] = RAW_CLASS_PERIODS.map(
  ([section, startTime, endTime]) => ({
    section,
    name: `第${section}节`,
    startTime,
    endTime,
    startMinute: toMinutes(startTime),
    endMinute: toMinutes(endTime),
    isInUse: true,
  })
)

export function getDefaultSemesterCode(now: Date = new Date()): string {
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  if (month >= 8) {
    return `${year}01`
  }
  if (month === 1) {
    return `${year - 1}01`
  }
  return `${year - 1}02`
}

/**
 * 将 Orahako 常见的学期格式（如 "2025-2026-1"、"2025-2026-2"）规范化为乘方教务的 `xnxqdm`（如 "202501"、"202502"）。
 * 已是 6 位代码（如 "202501"）或其他格式时原样返回。
 */
export function normalizeSemesterCode(semester?: string): string {
  const trimmed = semester?.trim() ?? ""
  if (!trimmed) return ""
  const dashMatch = /^(\d{4})\s*-\s*\d{4}\s*-\s*(\d{1,2})$/.exec(trimmed)
  if (dashMatch) {
    return `${dashMatch[1]}${dashMatch[2].padStart(2, "0")}`
  }
  return trimmed
}

/**
 * 将乘方教务学期码（如 "202601"）格式化为 Orahako 展示格式（如 "2026-2027-1"）。
 */
export function formatSemesterDisplay(code: string): string {
  const trimmed = code.trim()
  const match = /^(\d{4})0?([12])$/.exec(trimmed)
  if (!match) return trimmed
  const year = Number.parseInt(match[1], 10)
  return `${year}-${year + 1}-${match[2]}`
}
