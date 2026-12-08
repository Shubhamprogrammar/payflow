import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["node_modules/**", "dist/**", "coverage/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      // Functional style: no class-based services. Errors are created via factories.
      "no-restricted-syntax": [
        "error",
        {
          selector: "ClassDeclaration",
          message: "Use functions and plain data instead of classes (see docs/architecture.md).",
        },
      ],
      "no-param-reassign": ["error", { props: false }],
      "prefer-const": "error",
      // Flags idiomatic option literals passed to Mongoose/MongoDB (schema options,
      // write concerns) whose types are declared as classes. Not a real hazard here.
      "@typescript-eslint/no-unsafe-class-instance-assignment": "off",
    },
  },
  {
    // supertest types response bodies as `any`; assertions on them are the point of the test.
    files: ["tests/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
    },
  },
  {
    // Executed by mongosh inside the mongo container.
    files: ["docker/mongo/*.js"],
    languageOptions: { globals: { rs: "readonly", db: "readonly", quit: "readonly" } },
  },
  {
    // k6 scripts: run by k6 (not node), which provides these globals
    files: ["load-tests/*.js"],
    languageOptions: {
      globals: { __ENV: "readonly", __VU: "readonly", __ITER: "readonly", open: "readonly" },
    },
  },
  {
    files: ["**/*.mjs", "**/*.js"],
    ...tseslint.configs.disableTypeChecked,
  },
);
