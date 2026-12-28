import { describe, expect, it, vi } from "vitest"
import CryptoJS from "crypto-js"
import { ProviderErrorCode } from "@orahako/academic-sdk"
import { JNMC_GPA_SCALE, JNMC_GRADE_SCALE, normalizeSemesterCode } from "../src/config"
import { encryptJnmcPassword } from "../src/crypto"
import { createJnmcSchoolProvider } from "../src/jnmc-provider"
import {
  computeAcademicCompletion,
  computeCreditSummary,
  computeGradeDistribution,
  computeGradeStatistics,
  mapAcademicWarningRows,
  mapCreditBatches,
  mapCreditDeclarations,
  mapCreditRecords,
  mapEvaluationTasks,
  mapEvaluationViewDetail,
  mapExamRows,
  mapGradeRows,
  mapScheduleRows,
  mapTrainingPlanRows,
  mapUnscheduledCourseTasks,
  parseInnovationCreditsFromAuditHtml,
  parseSectionRange,
  parseStudentInfoHtml,
  parseWeekList,
  selectPrimaryPersonalPlan,
} from "../src/parsers"

function createAuthTestProvider(
  fetchWithJar: ReturnType<typeof vi.fn>,
  snapshot: Record<string, unknown> = {},
  artifact: string | null = null
) {
  const session = {
    createCookieJar: vi.fn(() => ({ getAllCookies: async () => [] })),
    fetchWithJar,
    setArtifact: vi.fn(),
    getArtifact: vi.fn(() => artifact),
    getSnapshot: vi.fn(() => ({
      activeSchoolId: "jnmc",
      credential: null,
      username: null,
      isAuthenticated: false,
      sessionExpired: false,
      hasHydrated: true,
      artifacts: {},
      ...snapshot,
    })),
    clearCredential: vi.fn(),
    setSessionExpired: vi.fn(),
  }
  const provider = createJnmcSchoolProvider({
    query: { invalidate: vi.fn() } as never,
    session: session as never,
  })
  return { provider, session }
}

describe("encryptJnmcPassword", () => {
  it("encrypts password with verifycode repeated 4 times using AES-128-ECB", () => {
    const cipherHex = encryptJnmcPassword("Secret123", "ab12")
    const key = CryptoJS.enc.Utf8.parse("ab12ab12ab12ab12")
    const decrypted = CryptoJS.AES.decrypt(
      { ciphertext: CryptoJS.enc.Hex.parse(cipherHex) } as CryptoJS.lib.CipherParams,
      key,
      { mode: CryptoJS.mode.ECB, padding: CryptoJS.pad.Pkcs7 }
    ).toString(CryptoJS.enc.Utf8)

    expect(decrypted).toBe("Secret123")
  })
})

describe("parsers", () => {
  it("parses week ranges and odd/even flags", () => {
    expect(parseWeekList("1-4")).toEqual([1, 2, 3, 4])
    expect(parseWeekList("1-6(单),8,10-12(双)")).toEqual([1, 3, 5, 8, 10, 12])
  })

  it("parses section ranges", () => {
    expect(parseSectionRange("01,02")).toEqual({ startSection: 1, endSection: 2 })
    expect(parseSectionRange("0304")).toEqual({ startSection: 3, endSection: 4 })
    expect(parseSectionRange("091011")).toEqual({ startSection: 9, endSection: 11 })
    expect(parseSectionRange("01020304")).toEqual({ startSection: 1, endSection: 4 })
  })

  it("normalizes Orahako semester strings to JNMC xnxqdm codes", () => {
    expect(normalizeSemesterCode("2026-2027-1")).toBe("202601")
    expect(normalizeSemesterCode("2025-2026-2")).toBe("202502")
    expect(normalizeSemesterCode("202601")).toBe("202601")
    expect(normalizeSemesterCode("")).toBe("")
    expect(normalizeSemesterCode(undefined)).toBe("")
  })

  it("maps schedule rows to Orahako Course objects", () => {
    const courses = mapScheduleRows([
      {
        kcmc: "人体解剖学",
        teaxms: "张老师",
        zc: "1-8",
        xq: "2",
        jcdm: "01,02",
        jxcdmc: "太白湖教学楼201",
      },
    ])
    expect(courses).toHaveLength(1)
    expect(courses[0]).toMatchObject({
      name: "人体解剖学",
      teacher: "张老师",
      weekDay: 2,
      startSection: 1,
      endSection: 2,
      classroom: "太白湖教学楼201",
      weekList: [1, 2, 3, 4, 5, 6, 7, 8],
    })
  })

  it("merges same-time split-group rows with group annotations in note", () => {
    const courses = mapScheduleRows([
      {
        dgksdm: "3371996",
        flfzmc: "分组1",
        kcbh: "JS020",
        kcmc: "心理统计学",
        teaxms: "张傲雪",
        zc: "16",
        xq: "4",
        jcdm: "0607",
        jxbmc: "25级心理本-1[1-26]",
        jxcdmc: "心理测量室314/316",
        jxhjmc: "实验教学",
        sknrjj: "两因素重复测量设计的方差分析",
      },
      {
        dgksdm: "3371997",
        flfzmc: "分组2",
        kcbh: "JS020",
        kcmc: "心理统计学",
        teaxms: "李妮娜",
        zc: "16",
        xq: "4",
        jcdm: "0607",
        jxbmc: "25级心理本-1[1-26]",
        jxcdmc: "心理测量室314/316",
        jxhjmc: "实验教学",
        sknrjj: "两因素重复测量设计的方差分析",
      },
    ])

    expect(courses).toHaveLength(1)
    expect(courses[0]).toMatchObject({
      name: "心理统计学",
      code: "JS020",
      teacher: "张傲雪 / 李妮娜",
      classroom: "心理测量室314/316",
      weekDay: 4,
      startSection: 6,
      endSection: 7,
      classId: "25级心理本-1[1-26]",
      classType: "实验教学",
      note: "分组1: 张傲雪 / 分组2: 李妮娜 · 两因素重复测量设计的方差分析",
    })
    expect(courses[0].raw?.mergedRows).toHaveLength(2)
  })

  it("merges same-time split-group rows with different classrooms and includes room in group note", () => {
    const courses = mapScheduleRows([
      {
        dgksdm: "1",
        flfzmc: "分组1",
        kcmc: "心理统计学",
        teaxms: "张傲雪",
        zc: "16",
        xq: "4",
        jcdm: "0607",
        jxbmc: "25级心理本-1[1-26]",
        jxcdmc: "心理测量室314",
        jxhjmc: "实验教学",
      },
      {
        dgksdm: "2",
        flfzmc: "分组2",
        kcmc: "心理统计学",
        teaxms: "李妮娜",
        zc: "16",
        xq: "4",
        jcdm: "0607",
        jxbmc: "25级心理本-1[1-26]",
        jxcdmc: "心理测量室316",
        jxhjmc: "实验教学",
      },
    ])

    expect(courses).toHaveLength(1)
    expect(courses[0]).toMatchObject({
      teacher: "张傲雪 / 李妮娜",
      classroom: "心理测量室314 / 心理测量室316",
      note: "分组1: 张傲雪 (心理测量室314) / 分组2: 李妮娜 (心理测量室316)",
    })
    expect(courses[0].raw?.mergedRows).toHaveLength(2)
  })

  it("keeps group label without repeating teacher for single grouped row", () => {
    const courses = mapScheduleRows([
      {
        flfzmc: "分组1",
        kcmc: "心理统计学",
        teaxms: "李文福",
        zc: "10",
        xq: "2",
        jcdm: "0607",
        jxbmc: "25级心理本-1[1-26]",
        jxcdmc: "心理测量室314/316",
        jxhjmc: "实验教学",
        sknrjj: "平均数的显著性检验",
      },
    ])

    expect(courses).toHaveLength(1)
    expect(courses[0]).toMatchObject({
      teacher: "李文福",
      note: "分组1 · 平均数的显著性检验",
    })
    expect(courses[0].raw?.mergedRows).toBeUndefined()
  })

  it("preserves different courses scheduled at the same time", () => {
    const courses = mapScheduleRows([
      {
        kcmc: "生理学",
        teaxms: "王培香",
        zc: "14",
        xq: "4",
        jcdm: "0607",
        jxcdmc: "214教室",
        jxhjmc: "理论教学",
      },
      {
        kcmc: "心理统计学",
        teaxms: "李妮娜",
        zc: "14",
        xq: "4",
        jcdm: "0607",
        jxcdmc: "心理测量室314/316",
        jxhjmc: "实验教学",
      },
    ])

    expect(courses).toHaveLength(2)
    expect(courses.map((c) => c.name)).toEqual(["生理学", "心理统计学"])
  })

  it("merges consecutive single-section rows even when out of order", () => {
    const courses = mapScheduleRows([
      {
        dgksdm: "3404006",
        kcbh: "WY001A3",
        kcmc: "大学英语3",
        teaxms: "崔运君",
        zc: "16",
        xq: "4",
        jcdm: "09",
        jxbmc: "25级心理本-1",
        jxcdmc: "301",
        jxhjmc: "实验教学",
        sknrjj: "大学英语3",
      },
      {
        dgksdm: "3404005",
        kcbh: "WY001A3",
        kcmc: "大学英语3",
        teaxms: "崔运君",
        zc: "16",
        xq: "4",
        jcdm: "08",
        jxbmc: "25级心理本-1",
        jxcdmc: "301",
        jxhjmc: "实验教学",
        sknrjj: "大学英语3",
      },
    ])

    expect(courses).toHaveLength(1)
    expect(courses[0]).toMatchObject({
      name: "大学英语3",
      teacher: "崔运君",
      weekDay: 4,
      startSection: 8,
      endSection: 9,
    })
    expect(courses[0].raw?.mergedRows).toHaveLength(2)
  })

  it("does not merge consecutive sections across lunch or dinner breaks", () => {
    const courses = mapScheduleRows([
      {
        kcmc: "生理学",
        teaxms: "张老师",
        zc: "10",
        xq: "1",
        jcdm: "0405",
        jxcdmc: "214教室",
      },
      {
        kcmc: "生理学",
        teaxms: "张老师",
        zc: "10",
        xq: "1",
        jcdm: "0607",
        jxcdmc: "214教室",
      },
      {
        kcmc: "大学英语3",
        teaxms: "李老师",
        zc: "10",
        xq: "2",
        jcdm: "0910",
        jxcdmc: "301",
      },
      {
        kcmc: "大学英语3",
        teaxms: "李老师",
        zc: "10",
        xq: "2",
        jcdm: "1112",
        jxcdmc: "301",
      },
    ])

    expect(courses).toHaveLength(4)
    expect(courses.map((c) => [c.name, c.startSection, c.endSection])).toEqual([
      ["生理学", 4, 5],
      ["生理学", 6, 7],
      ["大学英语3", 9, 10],
      ["大学英语3", 11, 12],
    ])
  })

  it("maps grade rows to Orahako Grade objects", () => {
    const grades = mapGradeRows([
      {
        xnxqmc: "2025-2026-1",
        kcbh: "1001",
        kcmc: "系统解剖学",
        zcj: "88",
        cjjd: "3.8",
        xf: "4.5",
        xdfsmc: "必修",
        isactive: "1",
      },
    ])
    expect(grades[0]).toMatchObject({
      courseName: "系统解剖学",
      numericScore: 88,
      numericGradePoint: 3.8,
      numericCredit: 4.5,
      isMajor: true,
      isPass: true,
      isValid: true,
    })
  })

  it("maps exam rows to Orahako Exam objects", () => {
    const exams = mapExamRows(
      [
        {
          kcmc: "生理学",
          ksrq: "2026-12-20",
          kssj: "09:00--11:00",
          xqmc: "太白湖校区",
          kscdmc: "1-302",
          zwh: "18",
          ksaplxmc: "期末考试",
        },
      ],
      new Date("2026-12-15T10:00:00+08:00")
    )
    expect(exams[0]).toMatchObject({
      name: "生理学",
      startAt: "2026-12-20T09:00:00",
      endAt: "2026-12-20T11:00:00",
      status: "upcoming",
      examLocation: "太白湖校区 1-302",
      seatNumber: "18",
    })
  })

  it("parses student info HTML", () => {
    const html = `
      <table>
        <tr><th>学号</th><td>202505030122</td><th>姓名</th><td>测试同学</td></tr>
        <tr><th>院系名称</th><td>基础医学院</td><th>专业名称</th><td>临床医学</td></tr>
      </table>
    `
    expect(parseStudentInfoHtml(html)).toMatchObject({
      studentId: "202505030122",
      name: "测试同学",
      department: "基础医学院",
      major: "临床医学",
    })
  })
})

import { formatSemesterDisplay, JNMC_CLASS_PERIODS } from "../src/config"
import {
  buildCurrentWeekFromCalendar,
  computeGpaStats,
  parseSchedulePageMeta,
  parseWeekCalendarDates,
} from "../src/parsers"

describe("timetable optional helpers & GPA stats", () => {
  it("provides 14 JNMC class periods with valid start/end minutes", () => {
    expect(JNMC_CLASS_PERIODS).toHaveLength(14)
    expect(JNMC_CLASS_PERIODS[0]).toMatchObject({
      section: 1,
      startTime: "08:00",
      endTime: "08:40",
      startMinute: 480,
      endMinute: 520,
      isInUse: true,
    })
    expect(JNMC_CLASS_PERIODS[13]).toMatchObject({
      section: 14,
      startTime: "21:40",
      endTime: "22:20",
    })
  })

  it("formats Chengfang semester codes to Orahako display strings", () => {
    expect(formatSemesterDisplay("202601")).toBe("2026-2027-1")
    expect(formatSemesterDisplay("202502")).toBe("2025-2026-2")
  })

  it("parses schedule page meta (selected semester, current week, total weeks)", () => {
    const html = `
      <select id="xnxqdm" name="xnxqdm">
        <option value="202502">2025-2026-2</option>
        <option value="202601" selected="selected">2026-2027-1</option>
      </select>
      <select id="zc" name="zc">
        <option value="">全部</option>
        <option value="1">第1周</option>
        <option value="15" selected>第15周</option>
        <option value="22">第22周</option>
      </select>
    `
    expect(parseSchedulePageMeta(html)).toEqual({
      semesterCode: "202601",
      currentWeek: 15,
      totalWeeks: 22,
    })
  })

  it("parses week calendar dates from getKbRq.action payload", () => {
    const payload = [
      [],
      [
        { rq: "2026-09-02", xqmc: "3" },
        { rq: "2026-08-31", xqmc: "1" },
        { rq: "2026-09-06", xqmc: "7" },
      ],
    ]
    expect(parseWeekCalendarDates(payload)).toEqual({
      weekStartDate: "2026-08-31",
      weekEndDate: "2026-09-06",
      weekDates: ["2026-08-31", "2026-09-02", "2026-09-06"],
    })
  })

  it("computes current week from term calendar", () => {
    const current = buildCurrentWeekFromCalendar(
      {
        semester: "2026-2027-1",
        startDate: "2026-08-31",
        totalWeeks: 22,
        teachingWeeks: 18,
        isInUse: true,
      },
      "2026-12-15"
    )
    expect(current.week).toBe(16)
    expect(current.weekday).toBe(2)
    expect(current.weekStartDate).toBe("2026-12-14")
    expect(current.weekEndDate).toBe("2026-12-20")
    expect(current.weekDates).toHaveLength(7)
  })

  it("computes GPA stats from grades", () => {
    const stats = computeGpaStats([
      {
        courseName: "解剖学",
        numericScore: 90,
        numericGradePoint: 4.0,
        numericCredit: 4.0,
        isMajor: true,
        isPass: true,
        isValid: true,
        isDegreeCourse: false,
      },
      {
        courseName: "医学史",
        numericScore: 80,
        numericGradePoint: 3.0,
        numericCredit: 2.0,
        isMajor: false,
        isPass: true,
        isValid: true,
        isDegreeCourse: false,
      },
      {
        courseName: "生理学",
        numericScore: 50,
        numericGradePoint: 0,
        numericCredit: 3.0,
        isMajor: true,
        isPass: false,
        isValid: true,
        isDegreeCourse: false,
      },
    ])
    expect(stats).toMatchObject({
      numericRequiredCreditEarned: 4,
      numericElectiveCreditEarned: 2,
      numericRequiredCreditFailed: 3,
      numericGpaInitial: 2.44,
      numericWeightedAvg: 74.44,
      numericArithmeticAvg: 73.33,
    })
  })
})

describe("trainingPlan parsers", () => {
  it("selects primary training plan (jhlxdm === '01')", () => {
    const selected = selectPrimaryPersonalPlan([
      { jxjhdm: "2", jhlxdm: "02", jhlxmc: "素质计划" },
      { jxjhdm: "1", jhlxdm: "01", jhlxmc: "培养方案", nd: "2025", sydx: "应用心理学（本科）" },
    ])
    expect(selected?.jxjhdm).toBe("1")
  })

  it("maps training plan rows and skips extra-plan rows without jkcmc", () => {
    const plans = mapTrainingPlanRows([
      {
        jkcmc: "高等数学",
        jkcbh: "XX030",
        jxf: "3",
        jxdcd: "1",
        jxdfsmc: "必修",
        jkcdlmc: "专业课",
        jkcflmc: "专业基础课程",
        jxnxqmc: "2025-2026-1",
      },
      {
        jkcmc: "交流与恋爱心理学",
        jkcbh: "XXTS205006",
        jxf: "1",
        jxdcd: "3",
        jxdfsmc: "选修",
        jkcdlmc: "专业课",
        jkcflmc: "专业基础课程",
        xnxqdm1: "202501",
      },
      {
        jkcmc: "",
        ckcmc: "阅读与人文素养",
        ckcdldm: "05",
        cxf: "1",
        zcj: "95",
      },
    ])

    expect(plans).toHaveLength(2)
    expect(plans[0]).toEqual({
      courseName: "高等数学",
      courseCode: "XX030",
      credit: "3",
      courseType: "专业课",
      required: true,
      term: "2025-2026-1",
      courseGroup: "专业基础课程",
    })
    expect(plans[1]).toEqual({
      courseName: "交流与恋爱心理学",
      courseCode: "XXTS205006",
      credit: "1",
      courseType: "专业课",
      required: false,
      term: "2025-2026-1",
      courseGroup: "专业基础课程",
    })
  })

  it("computes academic completion including innovation credits and general electives", () => {
    expect(parseInnovationCreditsFromAuditHtml("var cxxf = 0.3; // 创新学分")).toBe(0.3)

    const completion = computeAcademicCompletion(
      { jxjhdm: "1007961", nd: "2025", jhlxdm: "01", jhlxmc: "培养方案", sydx: "应用心理学（本科）" },
      [
        {
          jkcmc: "高等数学",
          jkcdm: "XX090",
          ckcdm: "XX090",
          jxdcd: "1",
          jxf: "3",
          jzxs: "48",
          cxf: "3",
          czxs: "48",
          zcj: "74",
        },
        {
          jkcmc: "生理学",
          jkcdm: "YX014",
          ckcdm: "YX014",
          jxdcd: "1",
          jxf: "2.5",
          jzxs: "52",
          cxf: "2.5",
          czxs: "52",
          zcj: "41",
        },
        {
          jkcmc: "交流与恋爱心理学",
          jkcdm: "1004039",
          ckcdm: "1004039",
          jxdcd: "3",
          jxf: "1",
          jzxs: "16",
          cxf: "1",
          czxs: "16",
          zcj: "83",
        },
        {
          jkcmc: "",
          ckcmc: "阅读与人文素养",
          ckcdldm: "05",
          cxf: "1",
          zcj: "95",
        },
      ],
      "var cxxf = 0.3;"
    )

    expect(completion).toEqual({
      planName: "2025级 应用心理学（本科） 培养方案",
      totalRequired: "5.5",
      numericTotalRequired: 5.5,
      completed: "5.3",
      numericCompleted: 5.3,
      elective: "2",
      numericElective: 2,
      passed: false,
    })
  })

  it("maps academic warning rows", () => {
    const warnings = mapAcademicWarningRows([
      {
        xnxqmc: "2025-2026-2",
        yjlxmc: "学分预警",
        yjxx: "本学期不及格课程学分超过阈值",
        shztmc: "",
      },
    ])
    expect(warnings).toEqual([
      {
        warningType: "学分预警",
        warningLevel: "未申请",
        description: "本学期不及格课程学分超过阈值",
        term: "2025-2026-2",
      },
    ])
  })
})

describe("auth slice eager captcha contract", () => {
  it("declares captchaMode='always', loginUi, and supports refreshCaptcha", async () => {
    const fetchWithJar = vi.fn(async () => ({
      status: 200,
      headers: { "content-type": "image/jpeg;charset=UTF-8" },
      arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff]).buffer,
      text: async () => "",
    }))
    const provider = createJnmcSchoolProvider({
      query: { invalidate: vi.fn() } as never,
      session: {
        createCookieJar: () => ({ getAllCookies: async () => [] }),
        fetchWithJar,
        setArtifact: vi.fn(),
        getArtifact: vi.fn(),
        getSnapshot: () => ({}),
        clearCredential: vi.fn(),
        setSessionExpired: vi.fn(),
      } as never,
    })

    const auth = provider.slices.auth!
    expect(auth.captchaMode).toBe("always")
    expect(auth.loginUi?.subtitle).toContain("济宁医学院")
    const refreshed = await auth.refreshCaptcha?.()
    expect(refreshed).toMatch(/^data:image\/jpeg;base64,/)
    expect(fetchWithJar).toHaveBeenCalledTimes(1)
  })
})

describe("auth lifecycle hardening", () => {
  it("handles silent, interactive, and already-authenticated relogin", async () => {
    const expiredResponse = {
      status: 200,
      headers: {},
      text: async () => '<html id="login-form"></html>',
    }
    const silent = createAuthTestProvider(vi.fn(async () => expiredResponse))
    await expect(silent.provider.relogin({ silent: true })).resolves.toBe(false)
    expect(silent.session.setSessionExpired).toHaveBeenCalledWith(true)

    const interactive = createAuthTestProvider(vi.fn(async () => expiredResponse))
    await expect(interactive.provider.relogin()).rejects.toMatchObject({
      code: ProviderErrorCode.AUTH_INVALID_CREDENTIAL,
    })
    expect(interactive.session.setSessionExpired).not.toHaveBeenCalled()

    const active = createAuthTestProvider(
      vi.fn(async () => ({ status: 200, headers: {}, text: async () => "<html>welcome</html>" }))
    )
    await expect(active.provider.relogin()).resolves.toBe(true)
    expect(active.session.setSessionExpired).toHaveBeenCalledWith(false)
  })

  it("does not persist the Cookie artifact while preparing a captcha", async () => {
    const { provider, session } = createAuthTestProvider(
      vi.fn(async () => ({
        status: 200,
        headers: { "content-type": "image/jpeg" },
        arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff]).buffer,
        text: async () => "",
      }))
    )

    await provider.slices.auth!.prepareLogin()
    expect(session.setArtifact).not.toHaveBeenCalled()
  })

  it("ignores an in-flight captcha response after resetLoginSession", async () => {
    let resolveFetch!: (value: unknown) => void
    const pending = new Promise((resolve) => {
      resolveFetch = resolve
    })
    const { provider } = createAuthTestProvider(vi.fn(() => pending))
    const auth = provider.slices.auth!
    const preparing = auth.prepareLogin()

    auth.resetLoginSession()
    resolveFetch({
      status: 200,
      headers: { "content-type": "image/jpeg" },
      arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff]).buffer,
      text: async () => "",
    })

    await preparing
    expect(auth.getCaptchaUrl?.()).toBeNull()
  })

  it("clears the current username when resetLoginSession is called", async () => {
    const { provider } = createAuthTestProvider(
      vi.fn(async () => ({ status: 200, headers: {}, text: async () => "<html></html>" })),
      { username: "old-user", isAuthenticated: true },
      '[{"name":"JSESSIONID","value":"old"}]'
    )

    await provider.initialize()
    provider.slices.auth!.resetLoginSession()
    const info = await provider.slices.studentProfile!.getStudentInfo()

    expect(info.studentId).toBe("")
    expect(info.name).toBe("")
  })

  it("does not restore an authenticated state from an expired snapshot", async () => {
    const { provider } = createAuthTestProvider(
      vi.fn(),
      { isAuthenticated: true, sessionExpired: true },
      '[{"name":"JSESSIONID","value":"expired"}]'
    )

    await provider.initialize()
    expect(provider.slices.auth!.isAuthenticated()).toBe(false)
  })

  it.each([401, 403])("maps HTTP %s datagrid responses to AUTH_SESSION_EXPIRED", async (status) => {
    const { provider } = createAuthTestProvider(
      vi.fn(async () => ({ status, headers: {}, text: async () => "forbidden" }))
    )

    await expect(provider.slices.grades!.getGrades()).rejects.toMatchObject({
      code: ProviderErrorCode.AUTH_SESSION_EXPIRED,
    })
    expect(provider.slices.auth!.isAuthenticated()).toBe(false)
  })

  it("rejects null or empty login JSON and non-2xx login responses", async () => {
    for (const payload of ["null", "{}"]) {
      const invalidPayload = createAuthTestProvider(
        vi.fn(async () => ({ status: 200, headers: {}, text: async () => payload }))
      )
      await expect(
        invalidPayload.provider.slices.auth!.loginStep1({
          username: "test-user",
          password: "test-password",
          captcha: "ab12",
        })
      ).rejects.toMatchObject({ code: ProviderErrorCode.BACKEND_PROTOCOL_ERROR })
    }

    const failedStatus = createAuthTestProvider(
      vi.fn(async () => ({ status: 401, headers: {}, text: async () => "{}" }))
    )
    await expect(
      failedStatus.provider.slices.auth!.loginStep1({
        username: "test-user",
        password: "test-password",
        captcha: "ab12",
      })
    ).rejects.toMatchObject({ code: ProviderErrorCode.NETWORK_ERROR, status: 401 })
  })

  it("clears sessionExpired after a successful login", async () => {
    const { provider, session } = createAuthTestProvider(
      vi.fn(async () => ({
        status: 200,
        headers: {},
        text: async () => JSON.stringify({ code: 0, message: "ok" }),
      }))
    )

    const result = await provider.slices.auth!.loginStep1({
      username: "test-user",
      password: "test-password",
      captcha: "ab12",
    })

    expect(result.authenticated).toBe(true)
    expect(session.setSessionExpired).toHaveBeenCalledWith(false)
    expect(session.setArtifact).toHaveBeenCalledWith("jnmc.session.cookies", "[]", "jnmc")
  })
})

describe("Batch 1 & 2 parsers and slices", () => {
  it("maps unscheduled course tasks and distinguishes online vs in_person", () => {
    const courses = mapUnscheduledCourseTasks(
      [
        {
          kcmc: "心理统计学",
          kcbh: "JS020",
          teaxm: "李文福",
          xf: "4",
          kcdlmc: "专业课",
          xdfsmc: "必修",
        },
        {
          kcmc: "服装色彩搭配",
          kcbh: "WL20182309Z",
          teaxm: "",
          xf: "1",
          kcdlmc: "通识课",
          kcflmc: "人文科学类",
          xdfsmc: "选修",
          xmmc: "智慧树",
          jxbmc: "教学班1",
          kcrwdm: "1202358",
        },
        {
          kcmc: "大学生职业发展与就业指导",
          kcbh: "XS002",
          teaxm: "强景",
          xf: "1",
          kcdlmc: "公共课",
          xdfsmc: "必修",
          xmmc: "",
        },
      ],
      [
        {
          kcmc: "心理统计学",
          kcbh: "JS020",
          xq: "4",
          jcdm: "0607",
          zc: "16",
        },
      ]
    )

    expect(courses).toHaveLength(2)
    expect(courses[0]).toMatchObject({
      name: "服装色彩搭配",
      code: "WL20182309Z",
      weekDay: 0,
      startSection: 0,
      endSection: 0,
      credit: "1",
      courseType: "通识课",
      deliveryMode: "online",
      note: "智慧树 · 人文科学类 · 选修",
    })
    expect(courses[1]).toMatchObject({
      name: "大学生职业发展与就业指导",
      teacher: "强景",
      deliveryMode: "in_person",
    })

    const filtered = mapUnscheduledCourseTasks(
      [
        { kcmc: "服装色彩搭配", kcbh: "WL1", kcdlmc: "通识课", xdfsmc: "选修" },
        { kcmc: "职业发展", kcbh: "XS002", kcdlmc: "公共课", xdfsmc: "必修" },
      ],
      [],
      "通识"
    )
    expect(filtered.map((c) => c.name)).toEqual(["服装色彩搭配"])
  })

  it("computes grade statistics, distribution, and JNMC scales", () => {
    const grades = [
      { courseName: "A", courseCode: "C1", semester: "2025-2026-1", numericScore: 94, isMajor: true, isPass: true, isValid: true, isDegreeCourse: false },
      { courseName: "B", courseCode: "C2", semester: "2025-2026-1", numericScore: 83, isMajor: true, isPass: true, isValid: true, isDegreeCourse: false },
      { courseName: "C", courseCode: "C3", semester: "2025-2026-1", numericScore: 74, isMajor: true, isPass: true, isValid: true, isDegreeCourse: false },
      { courseName: "D", courseCode: "C4", semester: "2025-2026-1", numericScore: 62, isMajor: true, isPass: true, isValid: true, isDegreeCourse: false },
      { courseName: "E", courseCode: "C5", semester: "2025-2026-1", numericScore: 45, isMajor: false, isPass: false, isValid: true, isDegreeCourse: false },
      { courseName: "OtherTerm", courseCode: "C7", semester: "2025-2026-2", numericScore: 100, isMajor: true, isPass: true, isValid: true, isDegreeCourse: false },
      { courseName: "Ignored", courseCode: "C6", semester: "2025-2026-1", numericScore: 10, isMajor: false, isPass: false, isValid: false, isDegreeCourse: false },
    ]

    expect(computeGradeStatistics(grades, { semester: "2025-2026-1" })).toEqual({
      scope: "semester",
      semester: "2025-2026-1",
      highestScore: 94,
      lowestScore: 45,
      averageScore: 71.6,
    })

    expect(computeGradeStatistics(grades, { semester: "202501" })).toEqual({
      scope: "semester",
      semester: "202501",
      highestScore: 94,
      lowestScore: 45,
      averageScore: 71.6,
    })

    expect(computeGradeDistribution(grades, { semester: "2025-2026-1" }).map((d) => [d.levelCode, d.count])).toEqual([
      ["90-100", 1],
      ["80-89", 1],
      ["70-79", 1],
      ["60-69", 1],
      ["0-59", 1],
    ])

    expect(computeGradeDistribution(grades).map((d) => [d.levelCode, d.count])).toEqual([
      ["90-100", 2],
      ["80-89", 1],
      ["70-79", 1],
      ["60-69", 1],
      ["0-59", 1],
    ])

    expect(JNMC_GPA_SCALE.max).toBe(5.0)
    for (const score of [95, 90, 85, 80, 75, 70, 65, 60, 59]) {
      const gpa = score >= 60 ? (score - 50) / 10 : 0
      const band = JNMC_GPA_SCALE.bands.find((b) => gpa >= b.min)
      expect(JNMC_GRADE_SCALE.letterOfScore(score)).toBe(band?.letter)
    }
    expect(JNMC_GRADE_SCALE.letterOfGradeLevel("优秀")).toBe("A")
    expect(JNMC_GRADE_SCALE.letterOfGradeLevel("及格")).toBe("C")
    expect(JNMC_GRADE_SCALE.letterOfGradeLevel("不及格")).toBe("F")
  })

  it("maps credit batches, declarations, records, and summary", () => {
    const rows = [
      {
        sbxfdm: "1337363",
        xnxqmc: "2026-2027-1",
        xmlxmc: "创新创业实践学分",
        xmfl: "科研创新类",
        sqxf: "1.9",
        rdxf: "1.9",
        shztdm: "3",
        ztmc: "审核通过",
        xsbh: "202505030122",
        xsxm: "测试学生",
        yxmc: "精神卫生学院",
        zymc: "应用心理学（本科）",
      },
      {
        sbxfdm: "1310408",
        xnxqmc: "2025-2026-1",
        xmlxmc: "创新创业实践学分",
        xmfl: "科研创新类",
        sqxf: "0.3",
        rdxf: "0.3",
        shztdm: "3",
        ztmc: "审核通过",
      },
      {
        sbxfdm: "999",
        xnxqmc: "2025-2026-1",
        xmlxmc: "待审核项目",
        sqxf: "1.0",
        rdxf: "1.0",
        shztdm: "1",
        ztmc: "审核中",
      },
    ]

    expect(mapCreditBatches(rows)).toEqual([
      { batchId: "2026-2027-1", name: "2026-2027-1" },
      { batchId: "2025-2026-1", name: "2025-2026-1" },
    ])
    expect(mapCreditDeclarations(rows, { batchId: "2026-2027-1" })).toHaveLength(1)
    expect(mapCreditRecords(rows, { itemName: "待审核" })).toHaveLength(1)
    expect(computeCreditSummary(rows)).toEqual({
      studentId: "202505030122",
      name: "测试学生",
      department: "精神卫生学院",
      major: "应用心理学（本科）",
      totalCredits: 2.2,
    })
  })

  it("maps evaluation tasks and viewPj detail items", () => {
    const tasks = mapEvaluationTasks(
      [
        {
          dm: "3595927",
          pjdm: "14342320",
          kcmc: "国家安全教育",
          teaxm: "吕庆建",
          teabh: "2419038",
          jxhjmc: "理论教学",
          qsrq: "2025-09-22",
          jkrq: "2025-09-27",
          xnxqdm: "202501",
          xnxqmc: "2025-2026-1",
        },
        {
          dm: "3637200",
          pjdm: null,
          kcmc: "临床医学概论",
          teaxm: "姚林林",
          xnxqdm: "202502",
          xnxqmc: "2025-2026-2",
        },
      ],
      "qmpj"
    )

    expect(tasks[0]).toMatchObject({
      wid: "14342320",
      wjid: "14342320",
      courseName: "国家安全教育",
      teacherName: "吕庆建",
      term: "2025-2026-1",
      evalType: "qmpj",
      evalTypeName: "期末评价",
      status: "ended",
    })
    expect(tasks[1].wjid).toBeUndefined()
    expect(tasks[1].status).toBe("unknown")

    const detail = mapEvaluationViewDetail("14342320", [
      { zbmc: "具有高尚的师德风范", dtjg: "88" },
    ])
    expect(detail.wjid).toBe("14342320")
    expect(detail.questions).toHaveLength(1)
    expect(detail.questions[0].options[0]).toMatchObject({
      text: "88",
      score: 88,
      scoreRatio: 0.88,
    })
  })

  it("wires up Batch 1 & 2 slices on createJnmcSchoolProvider", async () => {
    const fetchWithJar = vi.fn(async (_jar: unknown, req: { url: string }) => {
      if (req.url.includes("xskktzd!getDataList.action")) {
        return {
          status: 200,
          headers: {},
          text: async () =>
            JSON.stringify({
              total: 1,
              rows: [{ kcmc: "服装色彩搭配", kcbh: "WL1", xmmc: "智慧树" }],
            }),
        }
      }
      if (req.url.includes("xsgrkbcx!getDataList.action")) {
        return { status: 200, headers: {}, text: async () => JSON.stringify({ total: 0, rows: [] }) }
      }
      if (req.url.includes("xskccjxx!getDataList.action")) {
        return {
          status: 200,
          headers: {},
          text: async () =>
            JSON.stringify({
              total: 2,
              rows: [
                { kcmc: "课程A", zcj: "90", isactive: "1" },
                { kcmc: "课程B", zcj: "80", isactive: "1" },
              ],
            }),
        }
      }
      if (req.url.includes("xscxxfxx!getDataList.action")) {
        return {
          status: 200,
          headers: {},
          text: async () =>
            JSON.stringify({
              total: 1,
              rows: [{ xnxqmc: "2026-2027-1", xmlxmc: "创新创业实践学分", rdxf: "1.9", shztdm: "3", ztmc: "审核通过" }],
            }),
        }
      }
      if (req.url.includes("XsHdgl/getDateList")) {
        return { status: 200, headers: {}, text: async () => JSON.stringify({ total: 0, rows: [] }) }
      }
      if (req.url.includes("teapj/pjDatas")) {
        return {
          status: 200,
          headers: {},
          text: async () =>
            JSON.stringify({
              total: 1,
              rows: [{ dm: "1", pjdm: null, kcmc: "课程A", teaxm: "张老师", xnxqdm: "202601" }],
            }),
        }
      }
      if (req.url.includes("teapj/viewPjData")) {
        return {
          status: 200,
          headers: {},
          text: async () => JSON.stringify([{ zbmc: "态度认真", dtjg: "95" }]),
        }
      }
      if (req.url.includes("xsjxjhxx!getDataList1.action")) {
        return { status: 200, headers: {}, text: async () => JSON.stringify({ total: 0, rows: [] }) }
      }
      return { status: 200, headers: {}, text: async () => "{}" }
    })

    const provider = createJnmcSchoolProvider({
      query: { invalidate: vi.fn() } as never,
      session: {
        createCookieJar: () => ({ getAllCookies: async () => [] }),
        fetchWithJar,
        setArtifact: vi.fn(),
        getArtifact: vi.fn(),
        getSnapshot: () => ({}),
        clearCredential: vi.fn(),
        setSessionExpired: vi.fn(),
      } as never,
    })

    const unscheduled = await provider.slices.timetable!.getUnscheduledCourses!({ semester: "2026-2027-1" })
    expect(unscheduled).toHaveLength(1)
    expect(unscheduled[0].deliveryMode).toBe("online")

    const stats = await provider.slices.grades!.getGradeStatistics!()
    expect(stats.averageScore).toBe(85)
    const dist = await provider.slices.grades!.getGradeDistribution!()
    expect(dist.find((d) => d.levelCode === "90-100")?.count).toBe(1)

    const summary = await provider.slices.credits!.getCreditSummary()
    expect(summary.totalCredits).toBe(1.9)
    const acts = await provider.slices.credits!.getCreditLibraryActivities({})
    expect(acts.items).toEqual([])

    const evalTypes = await provider.slices.evaluation!.getEvaluationTypes({ semester: "2026-2027-1" })
    expect(evalTypes).toHaveLength(2)
    expect(evalTypes[0].count).toBe(1)
    const detail = await provider.slices.evaluation!.getEvaluationDetail({ groupNo: "14342320", evalType: "qmpj" })
    expect(detail.questions).toHaveLength(1)
    await expect(
      provider.slices.evaluation!.submitEvaluation({ groupNo: "1", wjid: "1", evalType: "qmpj", answers: [] })
    ).rejects.toThrow("未开放评教时段")

    const recalc = await provider.slices.trainingPlan!.recalculateAcademicCompletion!()
    expect(recalc.lastCalculatedAt).toBeTruthy()
  })
})

describe("session initialization", () => {
  it("prefers persisted cookie artifact over older snapshot credential", async () => {
    const createCookieJar = vi.fn(() => ({ getAllCookies: async () => [] }))
    const provider = createJnmcSchoolProvider({
      query: { invalidate: vi.fn() } as never,
      session: {
        createCookieJar,
        fetchWithJar: vi.fn(),
        setArtifact: vi.fn(),
        getArtifact: vi.fn(() => '[{"name":"JSESSIONID","value":"fresh"}]'),
        getSnapshot: () => ({
          isAuthenticated: true,
          username: "202505030122",
          credential: '[{"name":"JSESSIONID","value":"stale"}]',
        }),
        clearCredential: vi.fn(),
        setSessionExpired: vi.fn(),
      } as never,
    })

    await provider.initialize()
    expect(createCookieJar).toHaveBeenLastCalledWith('[{"name":"JSESSIONID","value":"fresh"}]')
    expect(provider.slices.auth?.isAuthenticated()).toBe(true)
  })

  it("falls back to snapshot credential when cookie artifact is missing or empty", async () => {
    for (const artifact of [null, "[]"]) {
      const createCookieJar = vi.fn(() => ({ getAllCookies: async () => [] }))
      const provider = createJnmcSchoolProvider({
        query: { invalidate: vi.fn() } as never,
        session: {
          createCookieJar,
          fetchWithJar: vi.fn(),
          setArtifact: vi.fn(),
          getArtifact: vi.fn(() => artifact),
          getSnapshot: () => ({
            isAuthenticated: true,
            username: "202505030122",
            credential: '[{"name":"JSESSIONID","value":"login"}]',
          }),
          clearCredential: vi.fn(),
          setSessionExpired: vi.fn(),
        } as never,
      })

      await provider.initialize()
      expect(createCookieJar).toHaveBeenLastCalledWith('[{"name":"JSESSIONID","value":"login"}]')
    }
  })
})
