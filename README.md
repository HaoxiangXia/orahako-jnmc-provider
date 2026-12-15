# 济宁医学院教务 Provider (Orahako)

适用于 [Orahako（酸橙盒）](https://github.com/Youwenqwq/orahako) 的 **济宁医学院（Jining Medical University）** 乘方教务系统（`http://210.44.16.13`）教务数据插件。

## 已实现功能切片

- **认证 (`auth`)**：图形验证码获取（`GET /yzm`）、乘方教务 AES-128-ECB 口令加密登录、会话状态校验与注销。
- **课表 (`timetable`)**：学期课表全量分页拉取、14 节作息时间表（08:00–22:20）、学期周历与当前周次识别。
- **成绩 (`grades`)**：课程成绩明细、学分与绩点、加权/算术平均绩点及必修/选修学分统计。
- **考试 (`exams`)**：考试时间、校区/考场/座位号及学期格式自动规范化（`YYYY-YYYY-1/2` ↔ `YYYY01/02`）。
- **学籍 (`studentProfile`)**：学生个人学籍卡片信息解析。
- **培养方案 (`trainingPlan`)**：主培养方案课程修读核对、学业/学分完成度（含创新学分）统计、学籍预警查询。

## PWA 代理说明

在浏览器 PWA 模式下，教务系统地址 `http://210.44.16.13` 为公网 IPv4 HTTP 服务，需确保所用 Orahako Edge Proxy 已将 `210.44.16.13` 纳入允许列表。

## 本地开发与打包

```bash
pnpm install
pnpm run typecheck
pnpm run test
pnpm exec orahako pack . --strict
```

## 开源协议

基于 [GPL-3.0](./LICENSE) 协议开源。
