# 济宁医学院乘方教务系统接口备忘（已逆向、暂未接入）

本文件记录已从济宁医学院乘方教务系统（`http://210.44.16.13`）逆向确认、但当前插件尚未接入或仅部分接入的接口路径与数据结构，供后续功能扩展参考。所有示例字段均已脱敏。

> 生产代码 `src/config.ts` 中的 `JNMC_ENDPOINTS` 仅保留当前实际发起请求的端点。

---

## 1. 成绩分项明细（平时 / 期中 / 期末构成）

- **端点**：`GET /xskccjxx!getDetail.action?cjdm=<成绩代码>`
- **触发来源**：成绩列表 `xskccjxx!getDataList.action` 每行返回的 `cjdm` 字段
- **返回格式**：JSON 数组（通常 1 条对象），主要字段：
  - `zcj`：总成绩
  - `bkcj`：补考成绩
  - `bl1mc` ~ `bl5mc`：各分项名称（如平时、期中、期末、实验）
  - `bl1` ~ `bl5`：各分项占比
  - `cj1` ~ `cj5`：各分项得分
  - `onlyzcj` / `isrk`：是否仅展示总成绩 / 是否入库标记
- **未接入原因**：`@orahako/academic-sdk` 的 `Grade` 实体暂未定义标准分项成绩展示字段。

---

## 2. 第二课堂 — 学分转换

- **页面入口**：`GET /new/student/xfzh`
- **列表接口**：`POST /new/student/xfzh/getDataList`
  - 表单参数：`page=1&rows=100`
  - 返回格式：标准 EasyUI datagrid `{ total: number, rows: [...] }`
- **关联操作端点**（页面脚本提取，未调用）：
  - `/new/student/xfzh/kcxfsqadd`（新增转换申请）
  - `/new/student/xfzh/delzhsq`（删除转换申请）
- **未接入原因**：当前样本账号记录数为 0，尚未确认非空行字段结构。

---

## 3. 教师评价页面与开放时段检测

- **主入口（Tab 容器）**：`GET /new/student/teapj`
  - 内含两个 iframe Tab：
    - 期中评价：`/new/student/teapj/pjList.page?lx=qzpj`
    - 期末评价：`/new/student/teapj/pjList.page?lx=qmpj`
- **列表页面**：`GET /new/student/teapj/pjList.page?lx=qzpj|qmpj`
  - 包含学年学期下拉框 `<select id="xnxqdm">` 与开放时段提示（未开放时显示红色文案「未安排评价时间」，且服务端 JSP 会隐藏「进入评价」按钮及提交表单）。
- **已接入端点**：
  - `POST /new/student/teapj/pjDatas?lx=qzpj|qmpj`（列表数据）
  - `POST /new/student/teapj/viewPjData?pjdm=<评价代码>`（已评价明细）
- **待补全**：待学校开放评教窗口后，从 `pjList.page` 中抓取进入评价与提交问卷的接口，即可补全 `evaluation.submitEvaluation`。

---

## 4. 教务菜单中其他待扩展模块（来自 `GET /default!getMenu.action`）

| 菜单分组 | 模块名称 | 入口路径 | 潜在对接方向 |
| --- | --- | --- | --- |
| 选课报名 | 补考报名 | `xsbkbmxx!bkbmList.action` | `MakeupExamsSlice` |
| 信息查询 | 考级成绩（四六级等） | `xskjcjxx!kjcjList.action` | 自定义扩展 / 成绩补充 |
| 信息查询 | 体测成绩 | `xstccjxx!xstccjList.action` | 自定义扩展 |
| 信息查询 | 考勤情况 | `xsgrkqxx!xsGrkqList.action` | 自定义扩展 |
| 信息查询 | 学期注册 | `xsxqzccx!xsxqzccxList.action` | 自定义扩展 |
| 业务办理 | 选订教材 | `xyjcxx!xyjcMain.action` | 自定义扩展 |
| 第二课堂 | 活动报名 | `new/student/XsHdgl/main.page` | `CreditsSlice`（已接列表接口 `getDateList`） |
