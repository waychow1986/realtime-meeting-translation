/* 原型数据（写死）：meeting 素材 6 句（tests/fixtures/sentences.en.json 中的 meeting），中文取素材的参考译文。 */
window.PROTO_DATA = {
  // en：识别出的原文；zh：正常翻译的中文定稿；speak：发言时长（秒）；句间停顿 2 秒
  meeting: [
    { en: 'Good afternoon everyone, today we are going to review the sales report for the third quarter, and after that we will discuss the marketing plan for next year in detail.',
      zh: '大家下午好，今天我们将审阅第三季度的销售报告，之后我们将详细讨论明年的营销计划。', speak: 10 },
    { en: 'The new office in Singapore will open on the fifth of March.',
      zh: '新加坡的新办公室将于三月五日开业。', speak: 3.5 },
    { en: 'Our team has twelve engineers and four designers.',
      zh: '我们团队有十二名工程师和四名设计师。', speak: 3 },
    { en: 'We will not cancel the project because the budget has been approved.',
      zh: '我们不会取消这个项目，因为预算已经获批。', speak: 4 },
    { en: 'Please send the final contract to Michael before Friday afternoon.',
      zh: '请在周五下午之前把最终合同发给迈克尔。', speak: 3.5 },
    { en: 'The price of the product increased by fifteen percent last year.',
      zh: '该产品的价格去年上涨了百分之十五。', speak: 3.5 },
  ],
  gap: 2,
  finalDelay: 1.5,      // 说完到定稿（翻译服务正常时）
  firstFailDelay: 1.5,  // 说完到首次定稿翻译失败
  retryWait: 1,         // 现有规则：延迟重试一次（1 秒，或按服务返回最多 2 秒）
  retryFailDelay: 1.5,  // 重试请求到再次失败
  rejectDelay: 1.5,     // 服务直接拒绝（不重试）
  noticeDelay: 4,       // 重译一次后仍非中文，显示提示
  // 情形：每句的结果。ok 正常；fail 首次失败且重试也失败；reject 服务直接拒绝；notice 非中文提示
  cases: {
    normal:   { label: '翻译正常', plan: {} },
    fail3:    { label: '第 3 句翻译失败', plan: { 2: 'fail' } },
    reject3:  { label: '第 3 句被翻译服务拒绝', plan: { 2: 'reject' } },
    mixed:    { label: '第 3 句翻译失败 + 第 5 句未能翻译成中文', plan: { 2: 'fail', 4: 'notice' } },
    first:    { label: '第 1 句翻译失败', plan: { 0: 'fail' } },
    three:    { label: '第 4、5、6 句连续翻译失败', plan: { 3: 'fail', 4: 'fail', 5: 'fail' } },
  },
  // “数据很多”时预先放入的字幕，循环使用；每 17 条中有 1 条为没能翻译的句子
  filler: [
    '我们先回顾一下上周的行动项。',
    '设计评审已经在周二完成。',
    '测试环境下周一开始可以使用。',
    '客户希望在月底前看到第一个版本。',
    '这个问题我们会后单独再讨论。',
    '请大家在周四之前更新自己的进度。',
    '采购流程还需要财务部门确认。',
    '下一个议题是招聘计划。',
    '我们打算第二季度再增加两名测试人员。',
    '有没有人对这个安排有疑问？',
  ],
  fillerFailed: [
    'Let us move the vendor review to the next sprint and revisit the scope then.',
    'Can everyone confirm their availability for the offsite in January?',
  ],
};
