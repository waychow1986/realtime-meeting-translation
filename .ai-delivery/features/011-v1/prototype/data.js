/* 原型数据（写死）：meeting 素材 6 句（tests/fixtures/sentences.en.json 中的 meeting），中文取素材的参考译文。 */
window.PROTO_DATA = {
  // speak：该句发言时长（秒）；句间停顿 2 秒（素材说明）
  meeting: [
    { en: 'Good afternoon everyone, today we are going to review the sales report for the third quarter, and after that we will discuss the marketing plan for next year in detail.',
      zh: '大家下午好，今天我们将审阅第三季度的销售报告，之后我们将详细讨论明年的营销计划。', speak: 10 },
    { en: 'The new office in Singapore will open on the fifth of March.',
      zh: '新加坡的新办公室将于三月五日开业。', speak: 3.5, firstInterim: '新的' },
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
  noticeDelay: 4,       // 重译一次后仍非中文，显示提示
  // “数据很多”时预先放入的已定稿字幕，循环使用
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
};
