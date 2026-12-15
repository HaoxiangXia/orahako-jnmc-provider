import "@orahako/academic-sdk"
import { defineDictionary, definePlugin, PLUGIN_API_VERSION, type PluginManifest } from "@orahako/sdk"
import { JNMC_PLUGIN_ID, JNMC_SCHOOL_ID } from "./config"
import { createJnmcSchoolProvider } from "./jnmc-provider"

const jnmcDictionary = defineDictionary({
  zh: {
    plugin: {
      name: "济宁医学院教务",
      description: "济宁医学院乘方教务系统 Provider",
    },
  },
  en: {
    plugin: {
      name: "Jining Medical University",
      description: "Academic provider for Jining Medical University (Chengfang)",
    },
  },
})

const JNMC_INJECT = ["i18n", "storage", "providers", "http", "session", "query"] as const

export const manifest: PluginManifest = {
  id: JNMC_PLUGIN_ID,
  name: "济宁医学院教务",
  version: "1.0.0",
  apiVersion: PLUGIN_API_VERSION,
  kind: "provider",
  entry: "dist/index.js",
  minAppVersion: "0.15.0",
  author: "HaoxiangXia",
  homepage: "https://github.com/HaoxiangXia/orahako-jnmc-provider",
  description: "济宁医学院乘方教务系统 Provider（支持课表、作息时间、成绩与绩点统计、考试安排、学籍信息、培养方案与学籍预警）",
  categories: ["edu", "provider"],
  formFactors: ["desktop", "mobile"],
  hosts: ["210.44.16.13"],
  inject: [...JNMC_INJECT],
}

export const jnmcProviderPlugin = definePlugin({
  manifest,
  inject: JNMC_INJECT,
  apply(ctx) {
    ctx.i18n.register(jnmcDictionary)

    const unregister = ctx.providers.registerProvider(JNMC_SCHOOL_ID, () =>
      createJnmcSchoolProvider({
        http: ctx.http,
        storage: ctx.storage,
        i18n: ctx.i18n,
        query: ctx.query,
        session: ctx.session,
      })
    )

    ctx.effect(() => () => {
      unregister()
    })
  },
})

export default jnmcProviderPlugin
