import nextConfig from "eslint-config-next";

/**
 * پیکربندی ESLint (نسخهٔ ۹ — flat config).
 * پیش از ۱.۴ فایل پیکربندی وجود نداشت و `npm run lint` با خطای
 * "couldn't find eslint.config" متوقف می‌شد؛ این فایل آن شکاف را می‌بندد.
 */
const eslintConfig = [
  ...nextConfig,
  {
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
    },
  },
  {
    ignores: [".next/**", ".data/**", "node_modules/**", "next-env.d.ts", "public/**"],
  },
];

export default eslintConfig;
