import assert from 'node:assert/strict';

const isDarkTheme = async page => await page.locator('html').getAttribute('data-theme') === 'dark';
const iconStroke = icon => icon.evaluate(svg => getComputedStyle(svg).stroke);

// 调用方使用真实 SQLite/MCP 连接，并延迟状态通道回执，检查网络完成前的首屏。
export async function verifyArtifactCachedStatus(page, { releaseStatuses }) {
  await page.locator('#status').filter({ hasText: '已更新' }).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const prIcon = page.locator('.entry[data-kind="pr"] > .icon');
  assert.equal(await prIcon.getAttribute('data-icon'), 'pr-merged', '首屏应直接显示数据库中的最近 PR 状态');
  assert.equal(await iconStroke(prIcon), await isDarkTheme(page) ? 'rgb(188, 138, 255)' : 'rgb(155, 92, 255)', '已合并 PR 保持紫色');
  assert.equal(await page.locator('.entry[data-kind="issue"] > .icon').getAttribute('data-icon'), 'issue-closed', '首屏应直接显示数据库中的最近议题状态');
  assert.equal(await page.locator('.entry .additions').textContent(), '+12');
  assert.equal(await page.locator('.entry .issue-meta').textContent(), '4');
  await releaseStatuses();
  await page.locator('.entry[data-kind="pr"] > .icon[data-state="open"]').waitFor();
  await page.locator('.entry[data-kind="issue"] > .icon[data-state="open"]').waitFor();
}

export async function verifyArtifactPrFallback(page) {
  const pr = page.getByRole('button', { name: '查看详情：实现 PR', exact: true });
  const green = await isDarkTheme(page) ? 'rgb(133, 190, 164)' : 'rgb(69, 149, 118)';
  assert.equal(await iconStroke(pr.locator(':scope > [data-icon="pr"]')), green, '未取得状态的 PR 在列表使用绿色默认图标');
  assert.equal(await pr.locator('.diff, .icon.clock').count(), 0);
  await pr.click();
  await page.locator('#detail-status').filter({ hasText: '已读取' }).waitFor();
  assert.equal(await iconStroke(page.locator('.detail-title > [data-icon="pr"]')), green, '未取得状态的 PR 在详情使用绿色默认图标');
  assert.doesNotMatch(await page.locator('#detail-content').textContent(), /PR 状态|代码变更/);
}

// 一个已缓存的 GitLab MR 与 GitHub PR 同屏；实际刷新把 MR 更新为冲突，再模拟失去权限。
export async function verifyArtifactMrStatus(page, { releaseStatuses, denyMr }) {
  await page.locator('#status').filter({ hasText: '已更新' }).waitFor();
  const mr = page.getByRole('button', { name: '查看详情：实现 MR', exact: true });
  const pr = page.getByRole('button', { name: '查看详情：实现 PR', exact: true });
  assert.equal(await mr.locator(':scope > .icon').getAttribute('data-state'), 'merged', 'MR 首屏直接使用已保存状态');
  assert.equal(await mr.locator('.diff').count(), 0, 'MR 未查询增删行数');
  assert.equal(await pr.locator('.additions').textContent(), '+12');
  assert.equal(await pr.locator('.deletions').textContent(), '-3');

  await releaseStatuses();
  await mr.locator('.icon[data-state="conflict"]').waitFor();
  assert.equal(await mr.locator('.diff').count(), 0);
  await mr.click();
  await page.locator('#detail-status').filter({ hasText: '已读取' }).waitFor();
  const detail = page.locator('#detail-content');
  assert.match(await detail.textContent(), /MR 状态冲突/);
  assert.deepEqual((await detail.locator('dt').allTextContents()).slice(0, 2), ['类型', 'MR 状态'], '窄栏中的状态在长链接和时间之前');
  assert.doesNotMatch(await detail.textContent(), /代码变更|undefined/);

  await denyMr();
  await page.getByRole('button', { name: '刷新详情', exact: true }).click();
  const fallback = detail.locator('.detail-title > [data-icon="pr"]');
  await fallback.waitFor();
  const green = await isDarkTheme(page) ? 'rgb(133, 190, 164)' : 'rgb(69, 149, 118)';
  assert.equal(await iconStroke(fallback), green, 'MR 查询失败退回绿色默认图标');
  assert.doesNotMatch(await detail.textContent(), /MR 状态|代码变更/);
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  assert.equal(await iconStroke(mr.locator(':scope > [data-icon="pr"]')), green);
  assert.equal(await pr.locator('.additions').textContent(), '+12', '单条 MR 失败不擦除 GitHub PR 状态');
}

// 使用真实浏览器与 MCP 工具连接执行；调用方提供 page 和已注入 window.zcode 的正式 HTML。
export async function verifyArtifactPage(page) {
  await page.locator('#status').filter({ hasText: '已更新' }).waitFor();
  assert.equal(await page.locator('details').count(), 5);
  // 五分组固定顺序：PR、议题、会话、文件、链接；fixture 无议题条目，issue 分组呈现空态
  assert.deepEqual(await page.locator('details').evaluateAll(groups => groups.map(group => group.dataset.kind)),
    ['pr', 'issue', 'session', 'file', 'link']);
  assert.equal(await page.locator('details[data-kind="issue"] .group-empty').textContent(), '暂无议题');
  const pr = page.locator('details[data-kind="pr"]');
  assert.equal(await pr.locator('.count').textContent(), '1');
  await pr.locator('summary').click();
  assert.equal(await pr.getAttribute('open'), null);
  assert.equal(await pr.locator('.count').textContent(), '1');
  await page.getByRole('button', { name: '刷新列表', exact: true }).click();
  await page.locator('#status').filter({ hasText: '已更新' }).waitFor();
  assert.equal(await page.locator('details[data-kind="pr"]').getAttribute('open'), null);
  await page.locator('details[data-kind="pr"] summary').click();
  assert.equal(await page.locator('[data-icon="outgoing"]').count(), 1);
  assert.equal(await page.locator('[data-icon="incoming"]').count(), 1);
  for (const icon of ['outgoing', 'incoming']) {
    const bounds = await page.locator(`[data-icon="${icon}"] path`).boundingBox();
    assert.ok(bounds.width > 0 && bounds.height > 0, icon + ' 必须实际可见');
    assert.ok(await page.locator(`[data-icon="${icon}"]`).evaluate(svg => {
      const style = getComputedStyle(svg);
      return svg.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) > 0;
    }), icon + ' 必须有可绘制的视口');
  }
  for (const icon of ['pr', 'file', 'link']) assert.ok(await page.locator(`[data-icon="${icon}"]`).count() > 0);
  await verifyArtifactPrFallback(page);
  assert.equal(await page.locator('#detail-content a').getAttribute('href'), 'https://example.com/pull/1');
  assert.match(await page.locator('#detail-content').textContent(), /创建时间.*2026/s);
  await page.locator('#detail-content a').click();
  assert.deepEqual(await page.evaluate(() => window.openedLinks), ['https://example.com/pull/1']);
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  await page.getByRole('button', { name: '查看详情：实现会话', exact: true }).click();
  await page.locator('#detail-status').filter({ hasText: '已读取' }).waitFor();
  assert.match(await page.locator('#detail-content').textContent(), /正在运行.*查询时间/s);
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  await page.getByRole('button', { name: '查看详情：实现会话', exact: true }).click();
  await page.locator('#detail-status').filter({ hasText: '已读取' }).waitFor();
  assert.match(await page.locator('#detail-content').textContent(), /已完成/);
  await page.getByRole('button', { name: '刷新详情', exact: true }).click();
  await page.locator('#detail-status').filter({ hasText: '已读取' }).waitFor();
  assert.match(await page.locator('#detail-content').textContent(), /查询失败.*gateway_unavailable/s);
  assert.doesNotMatch(await page.locator('#detail-content').textContent(), /已完成/);
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  assert.equal(await page.locator('#list-view').isVisible(), true);
  // file 详情页的本机定位按钮：存在态可点击，缺失态灰化
  await page.locator('.entry[data-kind="file"]:not(:has(.icon.missing))').first().click();
  await page.locator('#detail-status').filter({ hasText: '已读取' }).waitFor();
  const reveal = page.locator('#detail-content .reveal');
  assert.equal(await reveal.count(), 1, 'file 详情页提供本机定位按钮');
  assert.equal(await reveal.textContent(), '用文件资源管理器打开');
  assert.equal(await reveal.isEnabled(), true, '存在态文件的定位按钮可点击');
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  await page.locator('.entry:has(.icon.missing)').first().click();
  await page.locator('#detail-status').filter({ hasText: '已读取' }).waitFor();
  const disabledReveal = page.locator('#detail-content .reveal');
  assert.equal(await disabledReveal.count(), 1);
  assert.equal(await disabledReveal.isDisabled(), true, '缺失态条目的定位按钮灰化');
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  assert.equal(await page.locator('#list-view').isVisible(), true);
  assert.match(await page.locator('#groups').textContent(), /<tag>/);
  assert.equal(await page.locator('#groups tag').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.getByRole('button', { name: '查看详情：实现会话', exact: true }).click();
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#list-view').isVisible(), true);
  assert.equal(await page.locator('#detail-view').isVisible(), false);
}
