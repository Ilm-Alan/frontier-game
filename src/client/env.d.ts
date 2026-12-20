declare module "*.css";
/**
 * False in a release bundle (build/client/main.ts defines it), which drops the dev panels and the tools' hooks whole;
 * unset where nothing defines it (tests, tools), so read it as `typeof __FRONTIER_DEV__ === "undefined" || __FRONTIER_DEV__`.
 */
declare const __FRONTIER_DEV__: boolean | undefined;
