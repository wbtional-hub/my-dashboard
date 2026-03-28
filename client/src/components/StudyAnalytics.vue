<template>
  <div class="study-wrapper" :class="{ 'is-mobile': isMobile }">
    <!-- 顶部栏（移动端） -->
    <header class="topbar" v-if="isMobile">
      <button class="menu-btn" type="button" @click="drawerOpen = true">☰</button>
      <div class="topbar-title">学习分析</div>
    </header>

    <!-- 侧栏 -->
    <aside class="sidebar" :class="{ open: isMobile && drawerOpen }">
      <button v-if="isMobile" class="close-btn" type="button" @click="drawerOpen = false">×</button>

      <div class="block">
        <label>考试类型</label>
        <select v-model="filters.typeId" @change="loadExams">
          <option value="">全部</option>
          <option v-for="t in dicts.types" :key="t.id" :value="t.id">{{ t.name }}</option>
        </select>
      </div>

      <div class="block">
        <label>时间</label>
        <input type="date" v-model="filters.from" @change="loadExams" />
        <span class="sep">—</span>
        <input type="date" v-model="filters.to" @change="loadExams" />
      </div>

      <div class="actions">
        <button class="btn primary" type="button" @click="handleClickStartNew">
          ＋ 新增
        </button>

        <button
          class="btn ghost"
          :class="{ active: ui.section === 'global' }"
          @click="handleClickGlobal"
        >
          🌐 全局分析
        </button>
      </div>

      <ul class="exam-list">
        <li
          v-for="ex in exams"
          :key="ex.id"
          @click.stop="selectExam(ex)"
          :class="{ active: ex.id === currentId }"
        >
          <div class="tt">{{ ex.term_tag }}</div>
          <div class="sub">{{ ex.exam_date }} · {{ typeName(ex.exam_type_id) }}</div>
          <button
            class="edit-btn"
            type="button"
            :disabled="locked"
            title="编辑本场学科成绩"
            @click.stop="onEdit(ex)"
          >
            编辑
          </button>
        </li>
        <li v-if="!exams.length" class="empty">暂无数据</li>
      </ul>
    </aside>

    <!-- 抽屉遮罩（移动端） -->
    <div v-if="isMobile && drawerOpen" class="overlay" @click="drawerOpen = false"></div>

    <!-- 右侧展示区 -->
    <section class="content">
      <div v-if="locked" class="lock-banner">登录已过期，请重新登录后再操作。</div>

      <!-- ====== 编辑表单 ====== -->
      <div v-if="editing" class="card form-card">
        <h3>{{ form.id ? '编辑考试' : '新增考试' }}</h3>

        <div class="grid">
          <label>学段标签</label>
          <input
            :disabled="locked"
            v-model.trim="form.term_tag"
            placeholder="如：2024-期中 / 2024-12月月考"
          />
          <label>考试类型</label>
          <select :disabled="locked" v-model="form.exam_type_id">
            <option v-for="t in dicts.types" :key="t.id" :value="t.id">{{ t.name }}</option>
          </select>
          <label>考试日期</label>
          <input :disabled="locked" type="date" v-model="form.exam_date" />
          <label>备注</label>
          <input :disabled="locked" v-model.trim="form.note" placeholder="可选" />
        </div>

        <h4>科目成绩</h4>
        <div
          class="totals-banner"
          style="margin:8px 0 14px;padding:10px 12px;border:1px solid #e5e7eb;border-radius:8px;background:#f8fafc;display:flex;gap:12px;align-items:center;"
        >
          <span style="font-size:13px;color:#64748b;">科目成绩合计</span>
          <span style="font-size:16px;font-weight:700;color:#111827;">
            {{ Number(formTotals.score).toFixed(1) }}
          </span>
          <span style="color:#94a3b8;">/</span>
          <span style="font-size:16px;font-weight:700;color:#111827;">
            {{ Number(formTotals.full).toFixed(1) }}
          </span>
        </div>
        <table class="table">
          <thead>
            <tr>
              <th style="width:200px;">科目</th>
              <th style="width:120px;">得分</th>
              <th style="width:120px;">满分</th>
              <th style="width:180px;">操作</th>
            </tr>
          </thead>
          <tbody>
            <template
              v-for="(r, idx) in form.subjects"
              :key="`${form.id || 'new'}-${r.subject_id || 'na'}-${idx}`"
            >
              <tr>
                <td>
                  <select :disabled="locked" v-model="r.subject_id" @change="onSubjectChange(r)">
                    <option v-for="s in dicts.subjects" :key="s.id" :value="s.id">
                      {{ s.name }}
                    </option>
                  </select>
                </td>
                <td>
                  <input :disabled="locked" type="number" step="0.01" v-model.number="r.score" />
                </td>
                <td>
                  <input
                    :disabled="locked"
                    type="number"
                    step="0.01"
                    v-model.number="r.full_score"
                    @input="onFullScoreInput(r)"
                  />
                </td>
                <td>
                  <button
                    :disabled="locked"
                    type="button"
                    class="link"
                    @click="form.subjects.splice(idx, 1)"
                  >
                    删除
                  </button>
                  <span style="color:#cbd5e1;"> · </span>
                  <button
                    :disabled="locked"
                    type="button"
                    class="link"
                    @click="openItems(r)"
                  >
                    {{
                      itemEditor && itemEditor.openKey === `${form.id}-${r.subject_id}`
                        ? '收起细项'
                        : '细项'
                    }}
                  </button>
                </td>
              </tr>

              <!-- 细项编辑器 -->
              <tr
                v-if="itemEditor && itemEditor.openKey === `${form.id}-${r.subject_id}`"
                class="subitems-row"
              >
                <td colspan="4">
                  <div class="subitems">
                    <div class="row-head">
                      <div
                        v-if="projection && itemEditor?.recoTop?.length"
                        class="muted"
                        style="margin:6px 0 10px;"
                      >
                        <strong>建议优先：</strong>
                        <span
                          v-for="(g, ii) in itemEditor.recoTop"
                          :key="ii"
                          style="margin-right:10px;"
                        >
                          <span
                            style="padding:2px 6px;border-radius:10px;background:#fff7ed;border:1px solid #fed7aa;"
                          >
                            {{ g.group }}（均失 {{ g.avgLoss }}）
                          </span>
                        </span>
                      </div>
                      <div>细项列表（题型/名称/总分/得分/得分率）</div>
                      <div class="muted" v-if="itemEditor.loading">载入中…</div>
                    </div>

                    <table class="table mini">
                      <thead>
                        <tr>
                          <th style="width:130px;">题型</th>
                          <th>细项名称</th>
                          <th style="width:110px;">题型总分</th>
                          <th style="width:110px;">得分</th>
                          <th style="width:90px;">得分率</th>
                          <th style="width:80px;"></th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="(it, i) in itemEditor.list" :key="i">
                          <td>
                            <input
                              :disabled="locked"
                              v-model.trim="it.item_group"
                              placeholder="选择题/填空题…"
                            />
                          </td>
                          <td>
                            <input
                              :disabled="locked"
                              v-model.trim="it.item_name"
                              placeholder="第1题/阅读I…"
                            />
                          </td>
                          <td>
                            <input
                              :disabled="locked"
                              type="number"
                              step="0.01"
                              v-model.number="it.full_score"
                              @input="calcItemSums()"
                            />
                          </td>
                          <td>
                            <input
                              :disabled="locked"
                              type="number"
                              step="0.01"
                              v-model.number="it.score"
                              @input="calcItemSums()"
                            />
                          </td>
                          <td class="rate">{{ itemRate(it) }}%</td>
                          <td>
                            <button
                              :disabled="locked"
                              type="button"
                              class="link"
                              @click="removeItemRow(i)"
                            >
                              删除
                            </button>
                          </td>
                        </tr>
                        <tr>
                          <td colspan="6">
                            <button
                              :disabled="locked"
                              type="button"
                              class="btn"
                              @click="addItemRow"
                            >
                              ＋ 行
                            </button>
                          </td>
                        </tr>
                      </tbody>
                      <tfoot>
                        <tr>
                          <td colspan="2" class="right">合计：</td>
                          <td>{{ itemEditor.sums.full }}</td>
                          <td>{{ itemEditor.sums.score }}</td>
                          <td colspan="2">
                            <span
                              :style="{
                                color:
                                  Math.abs(
                                    (itemEditor.sums.full || 0) -
                                      (+itemEditor.subjectRow.full_score || 0)
                                  ) < 1e-6 &&
                                  Math.abs(
                                    (itemEditor.sums.score || 0) -
                                      (+itemEditor.subjectRow.score || 0)
                                  ) < 1e-6
                                    ? '#16a34a'
                                    : '#dc2626'
                              }"
                            >
                              {{
                                Math.abs(
                                  (itemEditor.sums.full || 0) -
                                    (+itemEditor.subjectRow.full_score || 0)
                                ) < 1e-6 &&
                                Math.abs(
                                  (itemEditor.sums.score || 0) -
                                    (+itemEditor.subjectRow.score || 0)
                                ) < 1e-6
                                  ? '✅ 与该科得分/满分一致'
                                  : '❌ 与该科得分/满分不一致'
                              }}
                            </span>
                          </td>
                        </tr>
                      </tfoot>
                    </table>

                    <div class="actions">
                      <button
                        class="btn primary"
                        type="button"
                        :disabled="locked"
                        @click="saveItems"
                      >
                        保存细项
                      </button>
                      <span class="muted">保存时将严格校验：细项合计 = 该科得分/满分</span>
                    </div>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>

        <button
          :disabled="locked"
          class="btn ghost"
          type="button"
          @click.prevent.stop="addSubjectRow()"
        >
          ＋ 科目
        </button>

        <h4 style="margin-top:12px;">排名</h4>
        <table class="table">
          <thead>
            <tr>
              <th>维度</th>
              <th>科目（可选）</th>
              <th>名次</th>
              <th>总人数</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, idx) in form.rankings" :key="r.id ?? 'new-' + idx">
              <td>
                <select :disabled="locked" v-model="r.scope_id">
                  <option v-for="s in dicts.scopes" :key="s.id" :value="s.id">{{ s.name }}</option>
                </select>
              </td>
              <td>
                <select
                  :disabled="locked"
                  v-model="r.subject_id"
                  @change="() => {
                    if (r.subject_id) r.total = null
                    else r.total = r.total || 1
                  }"
                >
                  <option value="">— 总分 —</option>
                  <option v-for="s in dicts.subjects" :key="s.id" :value="s.id">
                    {{ s.name }}
                  </option>
                </select>
              </td>
              <td><input :disabled="locked" type="number" v-model.number="r.rank" /></td>
              <td>
                <input
                  :disabled="locked || !!r.subject_id"
                  type="number"
                  v-model.number="r.total"
                  :placeholder="r.subject_id ? '单科无需填写' : ''"
                />
              </td>
              <td>
                <button
                  :disabled="locked"
                  type="button"
                  class="link"
                  @click="form.rankings.splice(idx, 1)"
                >
                  删除
                </button>
              </td>
            </tr>
          </tbody>
        </table>
        <button
          :disabled="locked"
          class="btn ghost"
          type="button"
          @click.prevent.stop="addRanking()"
        >
          ＋ 维度
        </button>

        <details class="fold">
          <summary>市联考其他学校（可选）</summary>
          <table class="table">
            <thead>
              <tr>
                <th>学校</th>
                <th>科目</th>
                <th>得分</th>
                <th>排名维度</th>
                <th>名次</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(o, idx) in form.others" :key="idx">
                <td>
                  <select :disabled="locked" v-model="o.school_id">
                    <option v-for="s in dicts.schools" :key="s.id" :value="s.id">
                      {{ s.name }}
                    </option>
                  </select>
                </td>
                <td>
                  <select :disabled="locked" v-model="o.subject_id">
                    <option v-for="s in dicts.subjects" :key="s.id" :value="s.id">
                      {{ s.name }}
                    </option>
                  </select>
                </td>
                <td>
                  <input
                    :disabled="locked"
                    type="number"
                    step="0.01"
                    v-model.number="o.score"
                  />
                </td>
                <td>
                  <select :disabled="locked" v-model="o.scope_id">
                    <option value="">—</option>
                    <option v-for="s in dicts.scopes" :key="s.id" :value="s.id">
                      {{ s.name }}
                    </option>
                  </select>
                </td>
                <td><input :disabled="locked" type="number" v-model.number="o.rank" /></td>
                <td>
                  <button
                    :disabled="locked"
                    type="button"
                    class="link"
                    @click="form.others.splice(idx, 1)"
                  >
                    删除
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <button
            :disabled="locked"
            class="btn ghost"
            type="button"
            @click="
              form.others.push({
                school_id: dicts.schools[0]?.id,
                subject_id: dicts.subjects[0]?.id,
                score: 0,
                scope_id: '',
                rank: null
              })
            "
          >
            ＋ 学校
          </button>
        </details>

        <div class="actions">
          <button class="btn primary" :disabled="saving" type="button" @click="saveExam">
            {{ saving ? '保存中…' : '保存' }}
          </button>
          <button class="btn" type="button" @click="cancelEdit">取消</button>
          <button
            v-if="form.id"
            class="btn danger"
            :disabled="locked"
            type="button"
            @click="removeExam(form.id)"
          >
            删除
          </button>
        </div>
      </div>

      <!-- ====== 非编辑：右侧展示 ====== -->
      <div v-else class="cards">
        <!-- ① 全局分析 -->
        <template v-if="ui.section === 'global'">
          <div class="card">
            <div class="card-hd"><h3>成绩趋势（历史多场）</h3></div>

            <div class="trend-grid">
              <section
                v-for="s in LD_subjects"
                :key="s.subject_id"
                class="trend-card"
              >
                <div class="trend-head">
                  <div class="name">{{ s.subject_name }}</div>
                  <div class="mini">
                    <span class="score">{{ Number(s.score || 0) }}</span>
                    <span class="sep">/</span>
                    <span class="full">{{ Number(s.full_score || 0) }}</span>
                  </div>
                </div>
                <div
                  :ref="el => collectTrendRef(s.subject_id, el)"
                  class="trend-chart"
                ></div>
              </section>
            </div>
          </div>

          <!-- 排名趋势（历史多场） -->
          <div id="sec-ranks" class="card rank-trend-card">
            <div class="card-header">
              <h3>排名趋势（历史多场）</h3>
              <div class="scope-switch">
                <button
                  v-for="opt in rankScopeOptions"
                  :key="opt.value"
                  type="button"
                  class="chip"
                  :class="{ active: rankScopeSel === opt.value }"
                  @click="onClickRankScope(opt.value)"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <div class="rank-trend-grid">
              <div
                v-for="s in rankTrendSubjects"
                :key="s.subject_id"
                class="rank-trend-item"
              >
                <div class="title">
                  {{ s.subject_name || '未命名科目' }}
                </div>
                <div
                  class="rank-trend-chart"
                  :ref="el => collectRankTrendRef(s.subject_id, el)"
                ></div>
              </div>

              <div v-if="!rankTrendSubjects.length" class="empty-hint">
                暂无可用的排名趋势数据（请确认 /api/study/rank-trend 已返回数据）
              </div>
            </div>
          </div>

           <!-- 我的目标（统一优化版） -->
<div class="card goal-card">
  <div class="card-hd"><h3>我的目标</h3></div>

  <!-- 顶部选择器：响应式网格 -->
  <div class="goal-form">
    <div class="field">
      <label>学校</label>
      <select v-model="schoolSel">
        <option v-for="s in catalog.schools" :key="s.name" :value="s.name">{{ s.name }}</option>
      </select>
    </div>

    <div class="field">
      <label>专业</label>
      <select v-model="majorSel">
        <option v-for="m in (catalog.majorsBySchool[schoolSel] || [])" :key="m.major" :value="m.major">
          {{ m.major }}（{{ m.total }}）
        </option>
      </select>
    </div>

    <div class="field">
      <label>基线</label>
      <select v-model="goalSel.baseMode">
        <option value="recent3_weighted">最近3场加权</option>
        <option value="latest">最近一场</option>
      </select>
    </div>

    <div class="field">
      <label>策略</label>
      <select v-model="goalSel.strategy">
        <option value="roi_first">ROI 优先</option>
        <option value="balanced">平均分配</option>
        <option value="shortfall_first">短板优先</option>
      </select>
    </div>

    <div class="field">
      <label>近 N 场</label>
      <input type="number" min="1" max="8" v-model.number="goalSel.windowN" placeholder="默认 3" />
    </div>

    <div class="field">
      <label>难度归一</label>
      <select v-model="goalSel.normalizeMode">
        <option value="none">不归一</option>
        <option value="percentile">百分位</option>
        <option value="zscore">Z-Score（有对比数据时）</option>
      </select>
    </div>

    <div class="field">
      <label>单科上限（可选）</label>
      <input type="number" v-model.number="goalSel.maxPerSubject" placeholder="为空不限制" />
    </div>

    <div class="field meta" v-if="majorTotal">
      <label>目标总分</label>
      <div><span class="pill info">{{ Number(majorTotal).toFixed(0) }}</span></div>
    </div>
  </div>

  <!-- 生成按钮 -->
  <div class="btn-row">
    <button type="button" class="btn primary" :disabled="projLoading" @click="previewProjection">
      {{ projLoading ? '生成中…' : '生成方案' }}
    </button>
  </div>

  <!-- 目标拆分：简洁表 -->
  <table v-if="majorTotal" class="mini-table">
    <thead>
      <tr><th>科目</th><th class="right">建议区间</th><th class="right">中心</th><th class="right">满分</th></tr>
    </thead>
    <tbody>
      <tr v-for="r in splitTotalIntoSix(majorTotal, dicts.subjects, projection?.baseline?.by_subject)" :key="r.name">
        <td>{{ r.name }}</td>
        <td class="right">{{ Number(r.low).toFixed(0) }} – {{ Number(r.high).toFixed(0) }}</td>
        <td class="right">{{ Number(r.center).toFixed(0) }}</td>
        <td class="right">{{ Number(r.full).toFixed(0) }}</td>
      </tr>
    </tbody>
  </table>

  <!-- 方案摘要 -->
  <div v-if="projection" class="plan-summary">{{ projectionSummary }}</div>

  <!-- 分配表（美学优化版） -->
  <table v-if="projectionRows.length" class="plan-table plan-table--pretty">
    <thead>
      <tr>
        <th style="width:160px; text-align:left;">科目</th>
        <th class="right">基线</th>
        <th class="right">建议增分</th>
        <th class="right">目标</th>
        <th class="right">差距</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="r in projectionRows" :key="r.name">
        <td class="subject">
          <span class="dot" :style="{ background: colorOf(r.name) }"></span>
          {{ r.name }}
        </td>
        <td class="right">{{ Number(r.base).toFixed(1) }}</td>
        <td class="right"><span class="delta">+{{ Number(r.add).toFixed(1) }}</span></td>
        <td class="right">{{ Number(r.target).toFixed(1) }}</td>
        <td class="right">
          <span :class="['gap', Number(r.gap) <= 0 ? 'ok' : Number(r.gap) < 8 ? 'mid' : 'warn']">
            {{ Number(r.gap).toFixed(1) }}
          </span>
        </td>
      </tr>
    </tbody>
    <tfoot>
      <tr>
        <td class="subject total">合计</td>
        <td class="right">{{ Number(projection?.baseline?.total || 0).toFixed(1) }}</td>
        <td class="right">+{{ Number(projection?.plan?.gain_total || 0).toFixed(1) }}</td>
        <td class="right">{{ Number(projection?.target?.total || 0).toFixed(1) }}</td>
        <td class="right">{{ Number(projection?.gap?.total || 0).toFixed(1) }}</td>
      </tr>
    </tfoot>
  </table>

  <p v-if="!targets.length && !majorTotal" class="muted empty-hint">
    暂无可用目标。可先在“我的目标”中新建，或从上方目录选择并保存为目标。
  </p>
</div>

<!-- KPI 卡片（沿用你的 kpis / prettyProjectionRows / barPct） -->
<div class="card plan-card" v-if="projection">
  <div class="plan-head">
    <h3>差距与方案</h3>
    <div class="head-actions">
      <span v-if="kpis" :class="['pill', kpis.light]">可实现度：{{ lightLabel(kpis.light) }}</span>
    </div>
  </div>

  <div class="stats" v-if="kpis">
    <div class="stat"><div class="label">基线总分</div><div class="value">{{ kpis.baseline }}</div></div>
    <div class="stat"><div class="label">目标总分</div><div class="value">{{ kpis.target }}</div></div>
    <div class="stat"><div class="label">总分差距</div><div class="value">{{ kpis.gap }}</div></div>
    <div class="stat"><div class="label">预计可提升</div><div class="value">{{ kpis.gain }}</div></div>
  </div>

  <table class="plan-table" v-if="prettyProjectionRows.length">
    <thead>
      <tr>
        <th style="width:180px;">科目</th>
        <th>达成进度</th>
        <th class="right">基线</th>
        <th class="right">建议增分</th>
        <th class="right">目标</th>
        <th class="right">差距</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="r in prettyProjectionRows" :key="r.name">
        <td class="subject">
          <span class="dot" :style="{ background: colorOf(r.name) }"></span>
          {{ r.name }} <span class="muted">/ {{ r.full }}</span>
        </td>
        <td>
          <div class="bar">
            <div class="bar-bg"></div>
            <div class="bar-base" :style="{ width: barPct(r).base + '%' }"></div>
            <div class="bar-add"  :style="{ width: barPct(r).add + '%', left: barPct(r).base + '%' }"></div>
          </div>
        </td>
        <td class="right">{{ Number(r.base).toFixed(1) }}</td>
        <td class="right"><span class="delta">+{{ Number(r.add).toFixed(1) }}</span></td>
        <td class="right">{{ Number(r.target).toFixed(1) }}</td>
        <td class="right">{{ Number(r.gap).toFixed(1) }}</td>
      </tr>
    </tbody>
  </table>
</div>
        </template>

        <!-- ② 单场视图 -->
        <template v-else>
          <!-- 本场概览 -->
          <div class="card">
            <h3>本场概览</h3>

            <div class="overview-layout">
              <aside class="overview-left">
                <div ref="examSummaryRef" class="donut big"></div>
                <ul class="stat-list">
                  <li>
                    <span>得分</span
                    ><b>
                      {{
                        (safeLastDetail.subjects || []).reduce(
                          (s, r) => s + Number(r.score || 0),
                          0
                        )
                      }}
                    </b>
                  </li>
                  <li>
                    <span>满分</span
                    ><b>
                      {{
                        (safeLastDetail.subjects || []).reduce(
                          (s, r) => s + Number(r.full_score || 0),
                          0
                        )
                      }}
                    </b>
                  </li>
                  <li>
                    <span>科目数</span
                    ><b>{{ (safeLastDetail.subjects || []).length }}</b>
                  </li>
                </ul>
              </aside>

              <section class="overview-right">
                <div class="subject-grid">
                  <div
                    v-for="s in LD_subjects"
                    :key="s.subject_id"
                    class="subject-card"
                  >
                    <div class="card-hd">
                      <div class="name">{{ s.subject_name }}</div>
                      <div class="mini-meta">
                        <span class="score">{{ Number(s.score || 0) }}</span>
                        <span class="sep">/</span>
                        <span class="full">{{ Number(s.full_score || 0) }}</span>
                        <span class="rate">
                          {{
                            Number(s.full_score || 0) > 0
                              ? (
                                  (Number(s.score || 0) * 100) /
                                  Number(s.full_score || 0)
                                ).toFixed(1) + '%'
                              : '0.0%'
                          }}
                        </span>
                      </div>
                    </div>
                    <div class="badges">
                      <span
                        v-if="
                          subjectMetaById[String(s.subject_id)]?.deltaPrev != null
                        "
                        :class="[
                          'badge',
                          subjectMetaById?.[String(s.subject_id)]?.deltaPrev >= 0
                            ? 'up'
                            : 'down'
                        ]"
                      >
                        Δ上场
                        {{
                          subjectMetaById?.[String(s.subject_id)]?.deltaPrev >= 0
                            ? '+'
                            : ''
                        }}{{
                          subjectMetaById?.[String(s.subject_id)]?.deltaPrev
                        }}
                      </span>

                      <span
                        v-if="
                          subjectMetaById[String(s.subject_id)]?.percentile != null
                        "
                        class="badge"
                      >
                        百分位
                        {{ subjectMetaById[String(s.subject_id)].percentile }}%
                      </span>

                      <span
                        v-if="subjectMetaById[String(s.subject_id)]?.rankStr"
                        class="badge"
                      >
                        排名
                        {{ subjectMetaById[String(s.subject_id)].rankStr }}
                      </span>

                      <span
                        v-if="
                          subjectMetaById[String(s.subject_id)]?.targetGap != null
                        "
                        class="badge ghost"
                      >
                        距目标
                        Δ{{ subjectMetaById[String(s.subject_id)].targetGap }}
                      </span>

                      <span
                        v-if="
                          subjectMetaById[String(s.subject_id)]?.avgRecent != null
                        "
                        class="badge ghost"
                      >
                        近{{
                          Math.min(3, (safeLastDetail.history || []).length)
                        }}场均
                        {{ subjectMetaById[String(s.subject_id)].avgRecent }}
                      </span>
                    </div>
                    <div
                      class="donut"
                      :ref="el => collectSubjectRef(s.subject_id, el)"
                    ></div>
                  </div>
                </div>
                <div class="muted tips">
                  提示：每个科目卡片展示得分/满分/达成率与环图。窗口尺寸变化会自动自适应。
                </div>
              </section>
            </div>
          </div>

          <div class="card">
            <div class="two-col-charts">
              <!-- 左：最新考试雷达 -->
              <section class="subcard">
                <div class="card-hd"><h3>最新考试雷达</h3></div>
                <div ref="radarRef" class="chart chart-360"></div>
              </section>

              <!-- 右：本场科目对比 -->
              <section class="subcard">
                <div class="card-hd"><h3>本场科目对比</h3></div>
                <div ref="compareRef" class="chart chart-360"></div>
              </section>
            </div>
          </div>

          <div class="card">
            <div class="two-col-charts">
              <!-- 左：本场排名 vs 同场 -->
              <section class="subcard">
                <div class="card-hd"><h3>本场排名 vs 同场排名</h3></div>
                <div ref="rankRef" class="chart chart-360"></div>
              </section>

              <!-- 右：同场联考对比 -->
              <section class="subcard">
                <div class="card-hd"><h3>同场联考对比</h3></div>
                <div ref="othersRef" class="chart chart-360"></div>
              </section>
            </div>
          </div>

          <div class="card">
            <div class="card-hd"><h3>洞察（Insights）</h3></div>
            <table class="table">
              <thead>
                <tr>
                  <th>科目</th>
                  <th>得分/满分</th>
                  <th>达成率</th>
                  <th>差距</th>
                  <th>较上场</th>
                  <th>结论</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in analysisRows" :key="r.subject_id">
                  <td>{{ r.subject_name }}</td>
                  <td>{{ r.score }} / {{ r.full_score }}</td>
                  <td>{{ (r.rate * 100).toFixed(1) }}%</td>
                  <td>{{ r.gap }}</td>
                  <td :style="{ color: r.delta >= 0 ? '#16a34a' : '#dc2626' }">
                    {{ r.delta >= 0 ? '+' + r.delta : r.delta }}
                  </td>
                  <td>{{ r.comment }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>
    </section>
  </div>
</template>

<script setup>
import { ref, computed, watch, nextTick, onMounted } from 'vue'
import useStudy from './studyAnalytics.logic'
import './studyAnalytics.css'
import { killGateOverlay } from '@/utils/gateCenter'

// 科目成绩合计
const formTotals = computed(() => {
  const list = Array.isArray(form?.subjects) ? form.subjects : []
  const score = list.reduce((s, r) => s + Number(r.score || 0), 0)
  const full = list.reduce((s, r) => s + Number(r.full_score || 0), 0)
  return { score, full }
})

const {
  locked,
  isMobile,
  drawerOpen,
  dicts,
  filters,
  exams,
  currentId,
  typeName,
  loadDicts,
  loadExams,
  selectExam,
  editing,
  form,
  startNew,
  cancelEdit,
  saveExam,
  removeExam,
  addSubjectRow,
  addRanking,
  editExam,
  onSubjectChange,
  onFullScoreInput,
  itemEditor,
  openItems,
  addItemRow,
  removeItemRow,
  saveItems,
  itemRate,
  calcItemSums,
  chartState,
  trendRef,
  radarRef,
  rankRef,
  othersRef,
  compareRef,
  renderTrend,
  analysisRows,
  collectTrendRef,
  renderSubjectTrends,
  rankScopeOptions,
  rankScopeSel,
  loadRankTrend,
  rankTrendSubjects,
  collectRankTrendRef,
  renderRankTrends,
  targets,
  goalSel,
  projection,
  projLoading,
  projErr,
  loadTargets,
  previewPlanByGoalId,
  lightStyle,
  saveCurrentProjection,
  projSaving,
  projRuns,
  projectionRows,
  projectionSummary,
  onGenPlanClick,
  previewProjection,
  catalog,
  schoolSel,
  majorSel,
  majorTotal,
  loadTargetCatalog,
  splitTotalIntoSix,
  examSummaryRef,
  subjectSummaryRef,
  activeSubjectId,
  setActiveSubject,
  collectSubjectRef,
  renderSubjectSummaries,
  subjectMetaById,
  computeSubjectMeta,
  kpis,
  fix1,
  onClickStartNew,
  onClickGlobal,
  barPct,
  lightLabel,
  colorOf,
  ui,
  switchSection,
  ensureStudyLogin,
  loadAssumps,
  saving,
  lastDetail
} = useStudy()

// 包装：新增、全局分析
const handleClickStartNew = async (...args) => {
  try {
    await onClickStartNew?.(...args)
    if (ui) ui.section = 'overview'
  } catch (e) {
    console.error('[Study] handleClickStartNew failed', e)
  }
}

const handleClickGlobal = async (...args) => {
  try {
    ui.section = 'global'
    await onClickGlobal?.(...args)
  } catch (e) {
    console.error('[Study] handleClickGlobal failed', e)
  }
}

// 排名维度切换
const onClickRankScope = async (val) => {
  try {
    await loadRankTrend(val)
    await nextTick()
    if (typeof renderRankTrends === 'function') {
      renderRankTrends()
    }
  } catch (e) {
    console.error('[Study] onClickRankScope failed', e)
  }
}

// 监听切到 global 时，第一次加载排名趋势
watch(
  () => ui.section,
  async (val) => {
    if (val !== 'global') return
    const scope =
      rankScopeSel ||
      (rankScopeOptions && rankScopeOptions[0] && rankScopeOptions[0].value)
    if (!scope) return
    await loadRankTrend(scope)
    await nextTick()
    if (typeof renderRankTrends === 'function') {
      renderRankTrends()
    }
  },
  { immediate: false }
)

const safeLastDetail = computed(() => {
  const v = lastDetail?.value ?? lastDetail
  return v && typeof v === 'object'
    ? v
    : { exam: null, subjects: [], ranks: [], others: [], history: [] }
})
const LD_subjects = computed(() =>
  Array.isArray(safeLastDetail.value.subjects)
    ? safeLastDetail.value.subjects
    : []
)
const LD_others = computed(() =>
  Array.isArray(safeLastDetail.value.others) ? safeLastDetail.value.others : []
)

watch(
  LD_subjects,
  async (arr) => {
    if (!arr.length) return
    await nextTick()
    await renderSubjectSummaries()
  },
  { immediate: true }
)

const onEdit = async (ex) => {
  if (typeof editExam !== 'function') {
    console.error('[Study] editExam 未从 useStudy 导出或被覆盖')
    alert('编辑功能未就绪，请刷新后重试')
    return
  }
  try {
    await editExam(ex)
    if (ui?.section === 'global') ui.section = 'overview'
  } catch (e) {
    console.error('[Study] editExam 调用失败', e)
    alert('加载考试详情失败')
  }
}

const activeGoalId = computed(
  () => Number(goalSel?.goalId || (targets[0] && targets[0].id) || 0)
)

onMounted(async () => {
  try {
    const ok = await ensureStudyLogin()
    if (!ok) {
      alert('分数管理页面加载失败：登录状态异常')
      return
    }
    await Promise.all([
      (async () => {
        try {
          await loadDicts()
        } catch (e) {
          console.error('[study] loadDicts failed', e)
          alert('加载字典失败')
        }
      })(),
      (async () => {
        try {
          await loadExams()
        } catch (e) {
          console.error('[study] loadExams failed', e)
          alert('加载列表失败')
        }
      })(),
      (async () => {
        try {
          await loadTargets()
        } catch (e) {
          console.error('[study] loadTargets failed', e)
        }
      })(),
      (async () => {
        try {
          await loadAssumps()
        } catch (e) {
          console.error('[study] loadAssumps failed', e)
        }
      })(),
      (async () => {
        try {
          await loadTargetCatalog()
        } catch (e) {
          console.error('[study] loadTargetCatalog failed', e)
        }
      })()
    ])
    await nextTick()
    await renderSubjectSummaries()
    try {
      killGateOverlay?.()
    } catch {}
    if (!ui.section) ui.section = 'overview'
  } catch (e) {
    console.error('[study] page init failed', e)
    alert('分数管理页面加载失败：初始化异常')
  }
})
</script>
