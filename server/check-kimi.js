const { generate, model } = require("./kimi");
const products = require("./products");
const example =
  "应用名：拾页。为阅读爱好者设计的读书笔记工具，支持拍下书页，框选感兴趣的段落保存为摘录，按书名分类，可以在摘录旁写下感想，支持搜索以前的笔记。开发说明：主题色为蓝色，订阅12元。";
generate(example)
  .then(({ name, product, review }) => {
    products.validate(product, Error);
    if (
      !name ||
      !product.tagline ||
      !product.summary ||
      review ||
      !product.features.length ||
      !product.scenarios.length
    )
      throw Error("样本文档输出不完整");
    console.log(JSON.stringify({ model, name, product, review }, null, 2));
  })
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
