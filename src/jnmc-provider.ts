import {
  defineSchoolProvider,
  ProviderError,
  ProviderErrorCode,
  type AcademicCompletion,
  type AcademicWarning,
  type AuthStatus,
  type CatalogPage,
  type CatalogQueryOptions,
  type ClassPeriod,
  type Course,
  type Credential,
  type CreditBatch,
  type CreditDeclaration,
  type CreditQueryOptions,
  type CreditRecord,
  type CreditSummary,
  type CurrentWeek,
  type CurrentWeekQueryOptions,
  type EvaluationDetail,
  type EvaluationDetailQuery,
  type EvaluationSubmitInput,
  type EvaluationTask,
  type EvaluationType,
  type Exam,
  type ExamQueryOptions,
  type GPAStats,
  type Grade,
  type GradeAnalyticsQueryOptions,
  type GradeDistribution,
  type GradeQueryOptions,
  type GradeStatistics,
  type LibraryActivity,
  type LoginStep1Input,
  type LoginStep1Result,
  type PageQueryOptions,
  type ProviderReloginOptions,
  type QueryService,
  type ScheduleQueryOptions,
  type SchoolProvider,
  type SessionService,
  type StudentInfo,
  type TermCalendar,
  type TermCalendarQueryOptions,
  type TermQueryOptions,
  type TrainingPlan,
  type UnscheduledCourseQueryOptions,
} from "@orahako/academic-sdk"
import {
  type CookieJar,
  type HttpResponse,
} from "@orahako/sdk"
import {
  formatSemesterDisplay,
  getDefaultSemesterCode,
  JNMC_BASE_URL,
  JNMC_CLASS_PERIODS,
  JNMC_ENDPOINTS,
  JNMC_GPA_SCALE,
  JNMC_GRADE_SCALE,
  JNMC_SCHEDULE_RULES,
  JNMC_SCHOOL_ID,
  JNMC_SCHOOL_NAME,
  normalizeSemesterCode,
} from "./config"
import { arrayBufferToBase64, encryptJnmcPassword } from "./crypto"
import {
  buildCurrentWeekFromCalendar,
  computeAcademicCompletion,
  computeCreditSummary,
  computeGpaStats,
  computeGradeDistribution,
  computeGradeStatistics,
  getShanghaiTodayYmd,
  JNMC_EVALUATION_TYPE_NAMES,
  mapAcademicWarningRows,
  mapCreditBatches,
  mapCreditDeclarations,
  mapCreditRecords,
  mapEvaluationTasks,
  mapEvaluationViewDetail,
  mapExamRows,
  mapGradeRows,
  mapScheduleRows,
  mapSecondClassActivities,
  mapTrainingPlanRows,
  mapUnscheduledCourseTasks,
  parseSchedulePageMeta,
  parseStudentInfoHtml,
  parseWeekCalendarDates,
  selectPrimaryPersonalPlan,
  type JnmcAcademicWarningRow,
  type JnmcCourseTaskRow,
  type JnmcCreditRow,
  type JnmcEvaluationRow,
  type JnmcEvaluationTypeCode,
  type JnmcEvaluationViewItem,
  type JnmcExamRow,
  type JnmcGradeRow,
  type JnmcPersonalPlanRow,
  type JnmcScheduleRow,
  type JnmcSecondClassActivityRow,
  type JnmcTrainingPlanCourseRow,
  type SchedulePageMeta,
} from "./parsers"

export interface JnmcProviderDeps {
  readonly query: QueryService
  readonly session: SessionService
}

interface JnmcLoginResponse {
  code?: number
  data?: string
  message?: string
}

interface JnmcDatagridResponse<T> {
  total?: number
  rows?: T[]
}

const COOKIE_ARTIFACT_KEY = "jnmc.session.cookies"

function isLoginPageHtml(html: string): boolean {
  return (
    html.includes('id="login-form"') ||
    html.includes("id='login-form'") ||
    html.includes("/new/login") ||
    html.includes("请输入验证码")
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function createJnmcSchoolProvider(deps: JnmcProviderDeps): SchoolProvider {
  let jar: CookieJar = deps.session.createCookieJar()
  let authenticated = false
  let currentUsername = ""
  let captchaDataUrl: string | null = null
  let inFlightCaptcha: Promise<void> | null = null
  let loginGeneration = 0

  async function serializeJar(): Promise<string> {
    const entries = await jar.getAllCookies()
    return JSON.stringify(entries)
  }

  async function persistJar(): Promise<void> {
    const serialized = await serializeJar()
    deps.session.setArtifact(COOKIE_ARTIFACT_KEY, serialized, JNMC_SCHOOL_ID)
  }

  function clearJar(): void {
    jar = deps.session.createCookieJar()
    deps.session.setArtifact(COOKIE_ARTIFACT_KEY, null, JNMC_SCHOOL_ID)
  }

  function advanceLoginGeneration(): void {
    loginGeneration += 1
    inFlightCaptcha = null
  }

  async function requestWithJar(
    url: string,
    init: {
      method: "GET" | "POST"
      headers?: Record<string, string>
      body?: string | URLSearchParams
      persist?: boolean
    }
  ): Promise<HttpResponse> {
    const res = await deps.session.fetchWithJar(jar, {
      url,
      method: init.method,
      headers: init.headers,
      body: init.body,
      redirect: "follow",
      timeoutMs: 20000,
    })
    if (init.persist !== false) {
      await persistJar()
    }
    return res
  }

  async function fetchJsonDatagridPage<T>(
    url: string,
    form: Record<string, string | number>
  ): Promise<{ total: number; rows: T[] }> {
    const body = new URLSearchParams()
    for (const [k, v] of Object.entries(form)) {
      body.set(k, String(v))
    }

    const res = await requestWithJar(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: body.toString(),
    })

    const text = await res.text()
    if (res.status === 401 || res.status === 403 || isLoginPageHtml(text)) {
      authenticated = false
      throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "教务会话已过期，请重新登录")
    }

    let parsed: JnmcDatagridResponse<T>
    try {
      parsed = JSON.parse(text) as JnmcDatagridResponse<T>
    } catch (err) {
      throw new ProviderError(
        ProviderErrorCode.BACKEND_PROTOCOL_ERROR,
        "教务接口返回了非 JSON 数据",
        err,
        res.status
      )
    }

    const rows = Array.isArray(parsed.rows) ? parsed.rows : []
    const total = typeof parsed.total === "number" ? parsed.total : rows.length
    return { total, rows }
  }

  async function fetchJsonDatagrid<T>(
    url: string,
    form: Record<string, string | number>
  ): Promise<T[]> {
    const { rows } = await fetchJsonDatagridPage<T>(url, form)
    return rows
  }

  async function fetchAllJsonDatagrid<T>(
    url: string,
    form: Record<string, string | number>,
    pageSize = 1000
  ): Promise<T[]> {
    const collected: T[] = []
    let page = 1
    while (page <= 20) {
      const { total, rows } = await fetchJsonDatagridPage<T>(url, {
        ...form,
        page,
        rows: pageSize,
      })
      collected.push(...rows)
      if (rows.length === 0 || collected.length >= total) {
        break
      }
      page += 1
    }
    return collected
  }

  async function fetchPrimaryTrainingPlanContext(): Promise<{
    plan: JnmcPersonalPlanRow | undefined
    rows: JnmcTrainingPlanCourseRow[]
  }> {
    const planList = await fetchJsonDatagrid<JnmcPersonalPlanRow>(JNMC_ENDPOINTS.trainingPlanList, {
      page: 1,
      rows: 50,
      sort: "jxjhbh",
      order: "asc",
    })
    const plan = selectPrimaryPersonalPlan(planList)
    if (!plan?.jxjhdm) {
      return { plan, rows: [] }
    }
    const rows = await fetchJsonDatagrid<JnmcTrainingPlanCourseRow>(
      JNMC_ENDPOINTS.trainingPlanCourses,
      {
        jxjhdm: plan.jxjhdm,
        jhfxdm: plan.jhfxdm ?? "",
        primarySort: " rwdm asc ",
        sort: "xnxqdm1",
        order: "asc",
      }
    )
    return { plan, rows }
  }

  async function fetchScheduleMeta(): Promise<SchedulePageMeta> {
    const res = await requestWithJar(JNMC_ENDPOINTS.schedulePage, { method: "GET" })
    const html = await res.text()
    if (isLoginPageHtml(html)) {
      authenticated = false
      throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "教务会话已过期，请重新登录")
    }
    return parseSchedulePageMeta(html)
  }

  async function fetchWeekCalendarPayload(semesterCode: string, week: number): Promise<unknown> {
    const url = `${JNMC_ENDPOINTS.scheduleWeekCalendar}?xnxqdm=${encodeURIComponent(semesterCode)}&zc=${encodeURIComponent(String(week))}`
    const res = await requestWithJar(url, {
      method: "GET",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
      },
    })
    const text = await res.text()
    if (isLoginPageHtml(text)) {
      authenticated = false
      throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "教务会话已过期，请重新登录")
    }
    try {
      return JSON.parse(text)
    } catch {
      return null
    }
  }

  async function getTermCalendar(options?: TermCalendarQueryOptions): Promise<TermCalendar> {
    const meta = await fetchScheduleMeta()
    const semesterCode =
      normalizeSemesterCode(options?.semester) || meta.semesterCode || getDefaultSemesterCode()
    const payload = await fetchWeekCalendarPayload(semesterCode, 1)
    const week1Dates = parseWeekCalendarDates(payload)
    const totalWeeks = meta.totalWeeks || 20
    const teachingWeeks = Math.min(totalWeeks, 18)

    return {
      semester: formatSemesterDisplay(semesterCode),
      ...(week1Dates.weekStartDate ? { startDate: week1Dates.weekStartDate } : {}),
      totalWeeks,
      teachingWeeks,
      isInUse: true,
    }
  }

  async function getCurrentWeek(options?: CurrentWeekQueryOptions): Promise<CurrentWeek> {
    const meta = await fetchScheduleMeta()
    const semesterCode =
      normalizeSemesterCode(options?.semester) || meta.semesterCode || getDefaultSemesterCode()

    if (options?.date) {
      const calendar = await getTermCalendar({ semester: semesterCode })
      return buildCurrentWeekFromCalendar(calendar, options.date, meta.currentWeek ?? 1)
    }

    const activeWeek = meta.currentWeek ?? 1
    const payload = await fetchWeekCalendarPayload(semesterCode, activeWeek)
    const parsedDates = parseWeekCalendarDates(payload)
    const todayYmd = getShanghaiTodayYmd()

    if (parsedDates.weekDates.length === 7 && parsedDates.weekStartDate && parsedDates.weekEndDate) {
      const idx = parsedDates.weekDates.indexOf(todayYmd)
      const nowSh = new Date(Date.now() + 8 * 60 * 60 * 1000)
      const jsDay = nowSh.getUTCDay()
      const weekday = idx >= 0 ? idx + 1 : jsDay === 0 ? 7 : jsDay
      return {
        week: activeWeek,
        weekday,
        semester: formatSemesterDisplay(semesterCode),
        date: todayYmd,
        weekStartDate: parsedDates.weekStartDate,
        weekEndDate: parsedDates.weekEndDate,
        weekDates: parsedDates.weekDates,
      }
    }

    const calendar = await getTermCalendar({ semester: semesterCode })
    return buildCurrentWeekFromCalendar(calendar, todayYmd, activeWeek)
  }

  async function getGrades(options?: GradeQueryOptions): Promise<Grade[]> {
    const rows = await fetchJsonDatagrid<JnmcGradeRow>(JNMC_ENDPOINTS.gradesList, {
      xnxqdm: normalizeSemesterCode(options?.semester),
      jhlxdm: "",
      page: options?.pageNumber ?? 1,
      rows: options?.pageSize ?? 500,
      sort: "xnxqdm,cjdm",
      order: "asc",
    })
    return mapGradeRows(rows)
  }

  async function getAcademicCompletion(): Promise<AcademicCompletion> {
    const { plan, rows } = await fetchPrimaryTrainingPlanContext()
    let auditHtml: string | undefined
    if (plan?.jxjhdm) {
      const url = `${JNMC_ENDPOINTS.trainingPlanAuditPage}?jxjhdm=${encodeURIComponent(plan.jxjhdm)}&jhlxdm=${encodeURIComponent(plan.jhlxdm ?? "01")}&jhfxdm=${encodeURIComponent(plan.jhfxdm ?? "")}`
      try {
        const res = await requestWithJar(url, { method: "GET" })
        const html = await res.text()
        if (res.status === 401 || res.status === 403 || isLoginPageHtml(html)) {
          authenticated = false
          throw new ProviderError(
            ProviderErrorCode.AUTH_SESSION_EXPIRED,
            "教务会话已过期，请重新登录"
          )
        }
        auditHtml = html
      } catch (error) {
        if (error instanceof ProviderError && error.code === ProviderErrorCode.AUTH_SESSION_EXPIRED) {
          throw error
        }
        // ignore optional innovation credits html failure
      }
    }
    return {
      ...computeAcademicCompletion(plan, rows, auditHtml),
      lastCalculatedAt: new Date().toISOString(),
    }
  }

  async function fetchAllCreditRows(): Promise<JnmcCreditRow[]> {
    return fetchAllJsonDatagrid<JnmcCreditRow>(JNMC_ENDPOINTS.creditRecordsList, {}, 200)
  }

  function normalizeEvaluationType(evalType?: string): JnmcEvaluationTypeCode {
    return evalType?.trim() === "qzpj" ? "qzpj" : "qmpj"
  }

  async function fetchEvaluationRows(
    evalType: JnmcEvaluationTypeCode,
    semester?: string
  ): Promise<JnmcEvaluationRow[]> {
    const semesterCode = normalizeSemesterCode(semester) || getDefaultSemesterCode()
    const url = `${JNMC_ENDPOINTS.evaluationList}?lx=${encodeURIComponent(evalType)}`
    return fetchAllJsonDatagrid<JnmcEvaluationRow>(
      url,
      {
        xnxqdm: semesterCode,
        primarySort: " dm asc",
        sort: "jkrq",
        order: "asc",
      },
      100
    )
  }

  async function prepareLogin(): Promise<void> {
    if (inFlightCaptcha) return inFlightCaptcha
    const gen = loginGeneration
    const request = (async () => {
      const url = `${JNMC_ENDPOINTS.captcha}?d=${Date.now()}`
      const res = await requestWithJar(url, { method: "GET", persist: false })
      if (gen !== loginGeneration) return
      if (res.status < 200 || res.status >= 300) {
        throw new ProviderError(
          ProviderErrorCode.NETWORK_ERROR,
          `获取验证码失败 (HTTP ${res.status})`,
          undefined,
          res.status
        )
      }
      const buf = await res.arrayBuffer()
      const contentTypeHeader = res.headers["content-type"]
      const mime =
        (Array.isArray(contentTypeHeader) ? contentTypeHeader[0] : contentTypeHeader)
          ?.split(";")[0]
          ?.trim() || "image/jpeg"
      const dataUrl = `data:${mime};base64,${arrayBufferToBase64(buf)}`
      if (gen !== loginGeneration) {
        return
      }
      captchaDataUrl = dataUrl
    })()
    inFlightCaptcha = request
    try {
      await request
    } finally {
      if (inFlightCaptcha === request) {
        inFlightCaptcha = null
      }
    }
  }

  function resetLoginSession(): void {
    advanceLoginGeneration()
    authenticated = false
    currentUsername = ""
    captchaDataUrl = null
    clearJar()
  }

  async function checkAuthStatus(): Promise<AuthStatus> {
    const res = await requestWithJar(JNMC_ENDPOINTS.welcome, { method: "GET" })
    const text = await res.text()
    const ok = res.status >= 200 && res.status < 400 && !isLoginPageHtml(text)
    authenticated = ok
    return { authenticated: ok }
  }

  async function loginStep1(input: LoginStep1Input): Promise<LoginStep1Result> {
    const gen = loginGeneration
    const captcha = input.captcha?.trim() ?? ""
    if (!captcha) {
      throw new ProviderError(ProviderErrorCode.AUTH_CAPTCHA_REQUIRED, "请输入图形验证码")
    }

    const encryptedPwd = encryptJnmcPassword(input.password, captcha)
    const body = new URLSearchParams({
      account: input.username.trim(),
      pwd: encryptedPwd,
      verifycode: captcha,
    })

    const res = await requestWithJar(JNMC_ENDPOINTS.login, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${JNMC_BASE_URL}/`,
      },
      body: body.toString(),
      persist: false,
    })

    if (gen !== loginGeneration) {
      throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "登录会话已重置，请重试")
    }
    if (res.status < 200 || res.status >= 300) {
      throw new ProviderError(
        ProviderErrorCode.NETWORK_ERROR,
        `登录接口失败 (HTTP ${res.status})`,
        undefined,
        res.status
      )
    }

    const text = await res.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (err) {
      throw new ProviderError(
        ProviderErrorCode.BACKEND_PROTOCOL_ERROR,
        "登录接口返回格式异常",
        err,
        res.status
      )
    }

    if (!isPlainObject(parsed) || Object.keys(parsed).length === 0) {
      throw new ProviderError(
        ProviderErrorCode.BACKEND_PROTOCOL_ERROR,
        "登录接口返回格式异常",
        undefined,
        res.status
      )
    }
    const payload = parsed as JnmcLoginResponse

    const code = typeof payload.code === "number" ? payload.code : -1
    if (code < 0) {
      const msg = payload.message?.trim() || "登录失败"
      if (msg.includes("验证码")) {
        throw new ProviderError(ProviderErrorCode.AUTH_CAPTCHA_REQUIRED, msg)
      }
      if (msg.includes("密码") || msg.includes("账号") || msg.includes("用户")) {
        throw new ProviderError(ProviderErrorCode.AUTH_INVALID_CREDENTIAL, msg)
      }
      throw new ProviderError(ProviderErrorCode.BACKEND_BUSINESS_ERROR, msg)
    }

    if (gen !== loginGeneration) {
      throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "登录会话已重置，请重试")
    }
    const serialized = await serializeJar()
    if (gen !== loginGeneration) {
      throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "登录会话已重置，请重试")
    }
    authenticated = true
    currentUsername = input.username.trim()
    captchaDataUrl = null
    deps.session.setArtifact(COOKIE_ARTIFACT_KEY, serialized, JNMC_SCHOOL_ID)
    deps.session.setSessionExpired(false)

    return {
      authenticated: true,
      needsMfa: false,
      username: currentUsername,
      credential: serialized,
    }
  }

  async function login(credential: Credential): Promise<void> {
    const captcha =
      typeof credential.metadata?.captcha === "string" ? credential.metadata.captcha : undefined
    await loginStep1({
      username: credential.username,
      password: credential.password,
      captcha,
    })
  }

  return defineSchoolProvider({
    id: JNMC_SCHOOL_ID,
    name: JNMC_SCHOOL_NAME,
    timeZone: JNMC_SCHEDULE_RULES.timeZone,
    async initialize() {
      const snap = deps.session.getSnapshot()
      if (snap.username) {
        currentUsername = snap.username
      }
      const artifactCookies = deps.session.getArtifact(COOKIE_ARTIFACT_KEY, JNMC_SCHOOL_ID)
      const restored =
        artifactCookies && artifactCookies !== "[]" ? artifactCookies : snap.credential
      if (restored) {
        try {
          jar = deps.session.createCookieJar(restored)
          authenticated = Boolean(snap.isAuthenticated && !snap.sessionExpired)
        } catch {
          jar = deps.session.createCookieJar()
        }
      }
    },
    async reset() {
      advanceLoginGeneration()
      try {
        await requestWithJar(JNMC_ENDPOINTS.logout, { method: "GET" })
      } catch {
        // ignore network errors during logout
      }
      resetLoginSession()
      deps.query.invalidate({ providerId: JNMC_SCHOOL_ID })
    },
    async logout() {
      advanceLoginGeneration()
      await this.reset()
      deps.session.clearCredential(JNMC_SCHOOL_ID)
    },
    async dispose() {
      advanceLoginGeneration()
      captchaDataUrl = null
    },
    async relogin(options?: ProviderReloginOptions): Promise<boolean> {
      const status = await checkAuthStatus()
      if (status.authenticated) {
        deps.session.setSessionExpired(false)
        return true
      }
      if (options?.silent === true) {
        deps.session.setSessionExpired(true)
        return false
      }
      throw new ProviderError(
        ProviderErrorCode.AUTH_INVALID_CREDENTIAL,
        "教务会话已过期，请输入验证码重新登录"
      )
    },
    slices: {
      auth: {
        captchaMode: "always",
        loginUi: {
          subtitle: "使用济宁医学院教务系统账号登录",
          usernameLabel: "学号",
          usernamePlaceholder: "请输入学号",
          passwordLabel: "密码",
          passwordPlaceholder: "请输入教务密码",
        },
        prepareLogin,
        resetLoginSession,
        login,
        loginStep1,
        checkAuthStatus,
        isAuthenticated: () => authenticated,
        getCaptchaUrl: () => captchaDataUrl,
        refreshCaptcha: async () => {
          captchaDataUrl = null
          await prepareLogin()
          return captchaDataUrl
        },
        checkCaptchaNeeded: async () => {
          if (!captchaDataUrl) {
            await prepareLogin()
          }
          return true
        },
      },
      timetable: {
        scheduleRules: JNMC_SCHEDULE_RULES,
        async getSchedule(options?: ScheduleQueryOptions): Promise<Course[]> {
          const semester = normalizeSemesterCode(options?.semester) || getDefaultSemesterCode()
          const rows = await fetchAllJsonDatagrid<JnmcScheduleRow>(JNMC_ENDPOINTS.scheduleList, {
            xnxqdm: semester,
            zc: options?.week !== undefined ? String(options.week) : "",
            sort: "zc,xq,jcdm",
            order: "asc",
          })
          return mapScheduleRows(rows, options?.week)
        },
        async getUnscheduledCourses(options?: UnscheduledCourseQueryOptions): Promise<Course[]> {
          const semester = normalizeSemesterCode(options?.semester) || getDefaultSemesterCode()
          const [taskRows, scheduleRows] = await Promise.all([
            fetchAllJsonDatagrid<JnmcCourseTaskRow>(JNMC_ENDPOINTS.courseTasksList, {
              xnxqdm: semester,
            }),
            fetchAllJsonDatagrid<JnmcScheduleRow>(JNMC_ENDPOINTS.scheduleList, {
              xnxqdm: semester,
              zc: "",
              sort: "zc,xq,jcdm",
              order: "asc",
            }),
          ])
          return mapUnscheduledCourseTasks(taskRows, scheduleRows, options?.courseCategory)
        },
        async getClassPeriods(): Promise<ClassPeriod[]> {
          return JNMC_CLASS_PERIODS.map((period) => ({ ...period }))
        },
        getTermCalendar,
        getCurrentWeek,
        async getCurrentWeekNumber(options?: CurrentWeekQueryOptions): Promise<number> {
          const current = await getCurrentWeek(options)
          return current.week
        },
      },
      grades: {
        gradeScale: JNMC_GRADE_SCALE,
        gpaScale: JNMC_GPA_SCALE,
        getGrades,
        async getGPAStats(): Promise<GPAStats> {
          const allGrades = await getGrades({ pageNumber: 1, pageSize: 1000 })
          return computeGpaStats(allGrades)
        },
        async getGradeStatistics(options?: GradeAnalyticsQueryOptions): Promise<GradeStatistics> {
          const grades = await getGrades({
            semester: options?.semester,
            pageNumber: 1,
            pageSize: 1000,
          })
          return computeGradeStatistics(grades, options)
        },
        async getGradeDistribution(
          options?: GradeAnalyticsQueryOptions
        ): Promise<GradeDistribution[]> {
          const grades = await getGrades({
            semester: options?.semester,
            pageNumber: 1,
            pageSize: 1000,
          })
          return computeGradeDistribution(grades, options)
        },
      },
      exams: {
        async getExams(options?: ExamQueryOptions): Promise<Exam[]> {
          const semester = normalizeSemesterCode(options?.semester) || getDefaultSemesterCode()
          const rows = await fetchJsonDatagrid<JnmcExamRow>(JNMC_ENDPOINTS.examsList, {
            xnxqdm: semester,
            ksaplxdm: "",
            kslbdm: "",
            page: 1,
            rows: 200,
            sort: "zc,xq,jcdm2",
            order: "asc",
          })
          return mapExamRows(rows)
        },
      },
      evaluation: {
        async getEvaluationTypes(options?: TermQueryOptions): Promise<EvaluationType[]> {
          const types: JnmcEvaluationTypeCode[] = ["qzpj", "qmpj"]
          const [qzRows, qmRows] = await Promise.all([
            fetchEvaluationRows("qzpj", options?.semester),
            fetchEvaluationRows("qmpj", options?.semester),
          ])
          const rowsByType: Record<JnmcEvaluationTypeCode, JnmcEvaluationRow[]> = {
            qzpj: qzRows,
            qmpj: qmRows,
          }
          return types.map((code) => ({
            code,
            name: JNMC_EVALUATION_TYPE_NAMES[code],
            count: rowsByType[code].filter((row) => !row.pjdm?.trim()).length,
          }))
        },
        async getPendingEvaluations(
          evalType: string,
          options?: TermQueryOptions
        ): Promise<EvaluationTask[]> {
          const normalized = normalizeEvaluationType(evalType)
          const rows = await fetchEvaluationRows(normalized, options?.semester)
          return mapEvaluationTasks(rows, normalized).filter((task) => !task.wjid)
        },
        async getEvaluationTasks(options?: TermQueryOptions): Promise<EvaluationTask[]> {
          const [qzRows, qmRows] = await Promise.all([
            fetchEvaluationRows("qzpj", options?.semester),
            fetchEvaluationRows("qmpj", options?.semester),
          ])
          return [
            ...mapEvaluationTasks(qzRows, "qzpj"),
            ...mapEvaluationTasks(qmRows, "qmpj"),
          ]
        },
        async getEvaluationDetail(query: EvaluationDetailQuery): Promise<EvaluationDetail> {
          const pjdm = query.groupNo?.trim()
          if (!pjdm) {
            return { wjid: query.groupNo, questions: [] }
          }
          const url = `${JNMC_ENDPOINTS.evaluationViewData}?pjdm=${encodeURIComponent(pjdm)}`
          const res = await requestWithJar(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
              "X-Requested-With": "XMLHttpRequest",
            },
            body: "",
          })
          const text = await res.text()
          if (isLoginPageHtml(text)) {
            authenticated = false
            throw new ProviderError(
              ProviderErrorCode.AUTH_SESSION_EXPIRED,
              "教务会话已过期，请重新登录"
            )
          }
          let parsed: unknown
          try {
            parsed = JSON.parse(text)
          } catch {
            return { wjid: pjdm, questions: [] }
          }
          const items = Array.isArray(parsed)
            ? (parsed as JnmcEvaluationViewItem[])
            : parsed &&
                typeof parsed === "object" &&
                Array.isArray((parsed as { rows?: unknown }).rows)
              ? ((parsed as { rows: JnmcEvaluationViewItem[] }).rows)
              : []
          return mapEvaluationViewDetail(pjdm, items)
        },
        async submitEvaluation(_input: EvaluationSubmitInput): Promise<void> {
          throw new ProviderError(
            ProviderErrorCode.BACKEND_BUSINESS_ERROR,
            "当前教务未开放评教时段，暂不支持提交评教"
          )
        },
      },
      studentProfile: {
        async getStudentInfo(): Promise<StudentInfo> {
          const res = await requestWithJar(JNMC_ENDPOINTS.studentInfoPage, { method: "GET" })
          const html = await res.text()
          if (isLoginPageHtml(html)) {
            authenticated = false
            throw new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, "教务会话已过期，请重新登录")
          }
          return parseStudentInfoHtml(html, currentUsername)
        },
      },
      trainingPlan: {
        async getTrainingPlan(_options?: PageQueryOptions): Promise<TrainingPlan[]> {
          const { rows } = await fetchPrimaryTrainingPlanContext()
          return mapTrainingPlanRows(rows)
        },
        getAcademicCompletion,
        recalculateAcademicCompletion: () => getAcademicCompletion(),
        async getAcademicWarnings(): Promise<AcademicWarning[]> {
          const rows = await fetchAllJsonDatagrid<JnmcAcademicWarningRow>(
            JNMC_ENDPOINTS.academicWarningsList,
            {
              sort: "xnxqdm",
              order: "desc",
            },
            100
          )
          return mapAcademicWarningRows(rows)
        },
      },
      credits: {
        async getCreditBatches(): Promise<CreditBatch[]> {
          const rows = await fetchAllCreditRows()
          return mapCreditBatches(rows)
        },
        async getCreditDeclarations(options?: CreditQueryOptions): Promise<CreditDeclaration[]> {
          const rows = await fetchAllCreditRows()
          return mapCreditDeclarations(rows, options)
        },
        async getCreditRecords(options?: CreditQueryOptions): Promise<CreditRecord[]> {
          const rows = await fetchAllCreditRows()
          return mapCreditRecords(rows, options)
        },
        async getAllCreditRecords(): Promise<CreditRecord[]> {
          const rows = await fetchAllCreditRows()
          return mapCreditRecords(rows)
        },
        async getCreditSummary(): Promise<CreditSummary> {
          const rows = await fetchAllCreditRows()
          return computeCreditSummary(rows)
        },
        async getCreditCompetitions(options?: CatalogQueryOptions) {
          return {
            items: [],
            pageIndex: options?.pageIndex ?? 1,
            totalPages: 0,
            totalRecords: 0,
          }
        },
        async getCreditLibraryActivities(
          options?: CatalogQueryOptions
        ): Promise<CatalogPage<LibraryActivity>> {
          const pageIndex = options?.pageIndex ?? 1
          const pageSize = 20
          const { total, rows } = await fetchJsonDatagridPage<JnmcSecondClassActivityRow>(
            JNMC_ENDPOINTS.secondClassActivities,
            {
              page: pageIndex,
              rows: pageSize,
              ...(options?.keyword?.trim() ? { hdmc: options.keyword.trim() } : {}),
            }
          )
          return {
            items: mapSecondClassActivities(rows),
            pageIndex,
            totalPages: total > 0 ? Math.ceil(total / pageSize) : 0,
            totalRecords: total,
          }
        },
      },
    },
  })
}
