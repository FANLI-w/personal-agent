export const purposes = {
  background: "项目背景",
  rule: "规范与要求",
  template: "模板与案例",
  reference: "参考资料",
  figure: "图与素材",
  evidence: "佐证材料",
  output: "归档成果",
  other: "其他",
};
export const message = (e: unknown) => {
  const value = e instanceof Error ? e.message : "操作未完成，请重试。";
  return value.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
};
