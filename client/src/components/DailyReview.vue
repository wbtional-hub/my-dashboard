<template>
  <div class="review-page" :class="{ mobile: isMobile }">
    <header class="review-hero">
      <div class="review-hero__main">
        <h1 class="review-hero__title">每日复盘</h1>
        <p class="review-hero__subtitle">
          通过日历、持仓全景、AI建议与复盘记录，快速完成当日复盘。
        </p>
      </div>
      <div class="review-hero__meta">
        <div class="review-date-chip">{{ selectedDateTitle }}</div>
      </div>
    </header>

    <section class="review-panel review-panel--account">
      <div class="review-section-head">
        <div>
          <h2 class="review-section-title">交易驾驶舱</h2>
          <p class="review-section-desc">在原有账户概览基础上，集中查看资金目标、仓位风险、综合状态与仓位一致性。</p>
        </div>
      </div>
      <div class="review-cockpit-shell">
        <div class="review-cockpit-core">
          <div class="review-summary-card review-summary-card--capital" :class="capitalAlertState ? `is-${capitalAlertState.level}` : ''">
            <div class="review-summary-card__head">
              <div class="review-summary-card__label">总资金</div>
              <div class="review-capital-badge" :style="{
                color: capitalAlertState.badgeColor,
                backgroundColor: capitalAlertState.badgeBgColor,
                borderColor: capitalAlertState.badgeBorderColor
              }">
                {{ capitalAlertState.badgeText }}
              </div>
            </div>
            <div class="review-capital-main">
              <div
                v-if="capitalAlertState.iconType !== 'none'"
                class="review-capital-icon"
                :class="`is-${capitalAlertState.iconType}`"
                aria-hidden="true"
              >
                {{ capitalAlertState.iconSymbol }}
              </div>
              <div class="review-summary-card__value review-summary-card__value--capital" :style="{ color: capitalAlertState.textColor }">
                {{ formattedTotalCapital }}
              </div>
            </div>
            <div class="review-capital-alert" :style="{
              '--capital-alert-bg': capitalAlertState.panelBgColor,
              '--capital-alert-border': capitalAlertState.panelBorderColor,
              '--capital-alert-accent': capitalAlertState.badgeColor
            }">
              <div class="review-capital-alert__title">{{ capitalAlertState.title }}</div>
              <div class="review-capital-alert__message">{{ capitalAlertState.message }}</div>
              <div v-if="capitalAlertState.stageText" class="review-capital-alert__meta">{{ capitalAlertState.stageText }}</div>
            </div>
          </div>

          <div class="review-cockpit-funds">
            <div class="review-summary-card review-summary-card--fund">
              <div class="review-summary-card__label">现金</div>
              <div class="review-summary-card__value review-summary-card__value--fund">{{ tradingCockpitState.cashLabel }}</div>
            </div>
            <div class="review-summary-card review-summary-card--fund">
              <div class="review-summary-card__label">市值</div>
              <div class="review-summary-card__value review-summary-card__value--fund">{{ tradingCockpitState.marketValueLabel }}</div>
            </div>
            <div class="review-summary-card review-summary-card--fund">
              <div class="review-summary-card__label">仓位</div>
              <div class="review-summary-card__value review-summary-card__value--fund" :style="{ color: positionRiskState.color }">
                {{ tradingCockpitState.positionRatioLabel }}
              </div>
            </div>
          </div>
        </div>

        <div class="review-cockpit-middle">
          <div class="review-summary-card review-summary-card--target">
            <div class="review-summary-card__label">目标区</div>
            <div class="review-cockpit-metric">
              <span>当前目标</span>
              <strong>{{ tradingCockpitState.targetLabel }}</strong>
            </div>
            <div class="review-cockpit-metric">
              <span>距离目标</span>
              <strong>{{ tradingCockpitState.distanceLabel }}</strong>
            </div>
            <div class="review-cockpit-metric review-cockpit-metric--soft">
              <span>当前阶段</span>
              <strong>{{ tradingCockpitState.stageText || '-' }}</strong>
            </div>
          </div>

          <div class="review-summary-card review-summary-card--risk">
            <div class="review-summary-card__label">风险状态区</div>
            <div class="review-status-stack">
              <div class="review-status-pill" :class="`is-${capitalAlertState.level}`">{{ capitalAlertState.badgeText }}</div>
              <div class="review-status-pill" :class="`is-${positionRiskState.level}`">{{ positionRiskState.badgeText }}</div>
              <div class="review-status-pill" :class="`is-${overallRiskState.overallLevel}`">{{ overallRiskState.overallText }}</div>
            </div>
            <div class="review-cockpit-text">{{ overallRiskState.actionText }}</div>
          </div>
        </div>

        <div class="review-cockpit-lower">
          <div class="review-summary-card review-summary-card--consistency">
            <div class="review-summary-card__head">
              <div class="review-summary-card__label">仓位一致性</div>
              <div v-if="positionMismatchState.hasPositionMismatch" class="review-status-pill" :class="`is-${positionMismatchState.level}`">
                {{ positionMismatchState.level === 'danger' ? '数据不一致预警' : '结构性预警' }}
              </div>
            </div>
            <div class="review-cockpit-metric">
              <span>汇总持仓</span>
              <strong>{{ tradingCockpitState.summaryPositionLabel }}</strong>
            </div>
            <div class="review-cockpit-metric">
              <span>分笔剩余</span>
              <strong>{{ tradingCockpitState.lotsRemainingLabel }}</strong>
            </div>
            <div class="review-cockpit-metric">
              <span>建议仓位</span>
              <strong>{{ accountOverview.suggested_position == null ? '-' : `${Number(accountOverview.suggested_position).toFixed(0)}%` }}</strong>
            </div>
            <div class="review-cockpit-metric">
              <span>实际仓位</span>
              <strong>{{ accountOverview.actual_position == null ? '-' : `${Number(accountOverview.actual_position).toFixed(0)}%` }}</strong>
            </div>
            <div v-if="positionMismatchState.hasPositionMismatch" class="review-cockpit-note">
              {{ positionMismatchState.mismatchText }}
            </div>
          </div>

          <div class="review-insight-card review-insight-card--support">
            <div class="review-insight-card__label">资金利用率</div>
            <div class="review-insight-card__text">{{ accountOverviewInsight.utilizationText }}</div>
          </div>

          <div class="review-insight-card review-insight-card--support">
            <div class="review-insight-card__label">现金与杠杆</div>
            <div class="review-insight-card__text">{{ accountOverviewInsight.cashBufferText }}；{{ accountOverviewInsight.leverageText }}</div>
          </div>

          <div class="review-insight-card review-insight-card--support">
            <div class="review-insight-card__label">仓位偏差建议</div>
            <div class="review-insight-card__text">{{ accountOverviewInsight.positionText }}</div>
          </div>
        </div>
      </div>

      <div v-if="positionMismatchState.hasPositionMismatch" class="review-mismatch-banner" :class="`is-${positionMismatchState.level}`">
        <div class="review-mismatch-banner__title">{{ positionMismatchState.mismatchText }}</div>
        <div class="review-mismatch-banner__text">{{ positionMismatchState.detailText }}</div>
      </div>

      <div class="review-cockpit-action">
        <div class="review-cockpit-action__label">行动提示</div>
        <div class="review-cockpit-action__text">{{ overallRiskState.actionText }}</div>
      </div>
    </section>

    <section class="review-panel review-panel--lots">
      <div class="review-section-head">
        <div>
          <h2 class="review-section-title">仓位座舱</h2>
          <p class="review-section-desc">继续保留分笔持仓全景，并补充仓位偏差与一致性预警。</p>
        </div>
        <div class="review-section-meta" v-if="latestQuoteDate">行情日期：{{ latestQuoteDate }}</div>
      </div>

      <div class="review-section-body">
        <div class="review-reminder">{{ REVIEW_REMINDER }}</div>
        <div v-if="positionMismatchState.hasPositionMismatch || accountOverviewInsight.positionText" class="review-lots-alerts">
          <div v-if="positionMismatchState.hasPositionMismatch" class="review-lots-alert" :class="`is-${positionMismatchState.level}`">
            {{ positionMismatchState.mismatchText }}
          </div>
          <div class="review-lots-alert">
            {{ accountOverviewInsight.positionText }}
          </div>
        </div>

        <div class="review-summary-grid">
          <div class="review-summary-card">
            <div class="review-summary-card__label">当前持仓股票数</div>
            <div class="review-summary-card__value">{{ snapshotSummary.stock_count || 0 }}</div>
          </div>
          <div class="review-summary-card">
            <div class="review-summary-card__label">分笔总数</div>
            <div class="review-summary-card__value">{{ snapshotSummary.lot_count || 0 }}</div>
          </div>
          <div class="review-summary-card">
            <div class="review-summary-card__label">总剩余股数</div>
            <div class="review-summary-card__value">{{ (snapshotSummary.total_qty_remaining || 0).toLocaleString() }}</div>
          </div>
          <div class="review-summary-card">
            <div class="review-summary-card__label">减仓 / 止盈建议</div>
            <div class="review-summary-card__value">{{ snapshotSummary.reduceCount || 0 }} / {{ snapshotSummary.exitCount || 0 }}</div>
          </div>
          <div class="review-summary-card">
            <div class="review-summary-card__label">保本 / 止损 lot</div>
            <div class="review-summary-card__value">{{ snapshotSummary.protectCapitalCount || 0 }} / {{ snapshotSummary.stopLossCount || 0 }}</div>
          </div>
          <div class="review-summary-card">
            <div class="review-summary-card__label">禁补 / 弱退 / 高风险</div>
            <div class="review-summary-card__value">{{ snapshotSummary.forbidAddCount || 0 }} / {{ snapshotSummary.weakExitCount || 0 }} / {{ snapshotSummary.highRiskCount || 0 }}</div>
          </div>
          <div class="review-summary-card">
            <div class="review-summary-card__label">平均纪律评分</div>
            <div class="review-summary-card__value">{{ snapshotSummary.avgDisciplineScore || 0 }}</div>
          </div>
        </div>

        <div v-if="snapshotLoading" class="review-empty-card">正在加载分笔持仓快照...</div>
        <div v-else class="review-lots-shell">
          <PositionLots readonly />
        </div>
      </div>
    </section>

    <section class="review-panel review-panel--hub">
      <div class="review-hub-layout">
        <div class="review-hub-main review-hub-main--calendar">
          <div class="review-hub-card review-hub-card--calendar">
            <DailyReviewCalendar
              :month-label="monthLabel"
              :weekdays="weekdays"
              :calendar-days="calendarDays"
              :month-summary="calendarMonthSummary"
              @prev-month="goPrevMonth"
              @next-month="goNextMonth"
              @select-date="selectReviewDate"
            />
          </div>
        </div>

        <div class="review-hub-main review-hub-main--action-board">
          <div class="review-hub-card review-hub-card--action-board">
            <div class="review-section-head">
              <div>
                <h2 class="review-section-title">当日行动板</h2>
                <p class="review-section-desc">根据仓位座舱与分笔建议自动生成，优先处理高优先级动作。</p>
              </div>
              <div class="review-section-meta">共 {{ actionListInsight.totalCount }} 条</div>
            </div>

            <div class="review-action-board-summary">
              <div class="review-action-board-summary__title">执行提醒</div>
              <div class="review-action-board-summary__text">{{ actionListInsight.tone }}</div>
            </div>

            <div v-if="actionListLoading" class="review-empty-card">
              正在加载当日动作清单...
            </div>
            <div v-else-if="!actionList.length" class="review-empty-card">
              当前日期没有待执行动作，系统仍会持续跟踪仓位变化。
            </div>
            <div v-else class="review-action-board">
              <div class="review-action-grid">
                <article
                  v-for="item in actionList"
                  :key="`${item.stock_code}-${item.lot_id || item.action_title || item.action_type}`"
                  class="review-action-card"
                  :class="[`is-${item.action_level}`, `status-${item.action_status || 'waiting'}`]"
                >
                  <div class="review-action-card__head">
                    <div class="review-action-card__identity">
                      <div class="review-action-card__name">{{ item.stock_name || '未命名标的' }}</div>
                      <div class="review-action-card__code">{{ item.stock_code || '-' }}</div>
                    </div>
                    <div class="review-action-card__tags">
                      <span class="review-action-chip review-action-chip--type">{{ item.action_type || item.action_title }}</span>
                    </div>
                  </div>
                  <div class="review-action-card__message">{{ item.action_message || item.action_condition }}</div>
                  <div class="review-action-card__meta">
                    <span class="review-action-chip" :class="`is-${item.action_priority || item.action_level}`">
                      优先级：{{ (item.action_priority || item.action_level) === 'high' ? '高' : (item.action_priority || item.action_level) === 'medium' ? '中' : '低' }}
                    </span>
                    <span class="review-action-chip review-action-chip--source">{{ item.source_label || '来自分笔建议 / 仓位座舱' }}</span>
                  </div>
                  <div v-if="item.action_status" class="review-action-card__foot">
                    <span class="review-action-chip" :class="`status-${item.action_status}`">
                      {{ item.action_status === 'triggered' ? '紧急处理' : item.action_status === 'pending' ? '待执行' : item.action_status === 'done' ? '已完成' : '持续观察' }}
                    </span>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="review-hub-main review-hub-main--analysis">
        <div class="review-hub-card review-hub-card--analysis">
          <div class="review-section-head">
            <div>
              <h2 class="review-section-title">复盘分析内容</h2>
              <p class="review-section-desc">系统结论、AI提示词与分析结果集中展示，帮助快速完成复盘与训练。</p>
            </div>
            <div class="review-action-row">
              <button class="review-btn review-btn--secondary" @click="fillAiPromptPreview">生成AI提示词</button>
              <button class="review-btn review-btn--secondary" @click="copyAiPrompt">一键复制 prompt</button>
            </div>
          </div>

          <div class="review-section-body">
            <div class="review-principles">
              <div v-for="item in REVIEW_PRINCIPLES" :key="item" class="review-principle-chip">{{ item }}</div>
            </div>

            <div class="review-insight-grid">
              <div class="review-insight-card">
                <div class="review-insight-card__label">当前持仓建议摘要</div>
                <div class="review-insight-card__text">{{ reviewPortfolioDigest.reviewPositionSummary }}</div>
              </div>
              <div class="review-insight-card">
                <div class="review-insight-card__label">本金保护摘要</div>
                <div class="review-insight-card__text">{{ reviewPortfolioDigest.reviewCapitalProtectionSummary }}</div>
              </div>
              <div class="review-insight-card">
                <div class="review-insight-card__label">明日处理提示</div>
                <div class="review-insight-card__text">{{ reviewPortfolioDigest.reviewTomorrowSuggestion }}</div>
              </div>
            </div>

            <div class="review-analysis-grid">
              <div class="review-analysis-card">
                <div class="review-analysis-card__title">今日市场结论</div>
                <div class="review-analysis-card__content">{{ systemAnalysis.marketConclusion }}</div>
              </div>
              <div class="review-analysis-card">
                <div class="review-analysis-card__title">操作问题总结</div>
                <div class="review-analysis-card__content">{{ systemAnalysis.behaviorConclusion }}</div>
              </div>
              <div class="review-analysis-card">
                <div class="review-analysis-card__title">持仓风险评估</div>
                <div class="review-analysis-card__content">{{ systemAnalysis.positionRisk }}</div>
              </div>
              <div class="review-analysis-card">
                <div class="review-analysis-card__title">明日策略建议</div>
                <div class="review-analysis-card__content">{{ systemAnalysis.nextDayAdvice }}</div>
              </div>
            </div>

            <div class="review-form-grid">
              <div class="review-field review-field--full">
                <label>适合提交给 AI 的结构化文本</label>
                <textarea :value="aiPromptText" readonly />
              </div>
              <div class="review-field review-field--full">
                <label>AI分析结果</label>
                <textarea v-model="aiResult" placeholder="可直接回填 AI 分析结果" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="review-panel review-panel--actions">
      <div class="review-section-head">
        <div>
          <h2 class="review-section-title">复盘操作区</h2>
          <p class="review-section-desc">快速记录市场判断、操作记录、持仓判断和明日计划。</p>
        </div>
      </div>
      <div class="review-section-body review-section-body--actions">
      <div class="review-operation-shell">
        <section class="sub-card">
          <div class="sub-card-head">
            <h3>市场判断</h3>
            <p>尽量用选择代替输入。</p>
          </div>
          <div class="review-form-grid review-form-grid--dense">
            <div class="review-field">
              <label>市场状态</label>
              <div class="review-chip-group">
                <button v-for="item in marketStatusOptions" :key="item" class="review-chip" :class="{ active: form.market_status === item }" @click="form.market_status = item">{{ item }}</button>
              </div>
            </div>
            <div class="review-field">
              <label>赚钱效应</label>
              <div class="review-chip-group">
                <button v-for="item in profitEffectOptions" :key="item" class="review-chip" :class="{ active: form.profit_effect === item }" @click="form.profit_effect = item">{{ item }}</button>
              </div>
            </div>
            <div class="review-field">
              <label>市场风格</label>
              <div class="review-chip-group">
                <button v-for="item in marketStyleOptions" :key="item" class="review-chip" :class="{ active: form.market_style === item }" @click="form.market_style = item">{{ item }}</button>
              </div>
            </div>
            <div class="review-field">
              <label>今日难度</label>
              <div class="review-chip-group">
                <button v-for="item in difficultyOptions" :key="item" class="review-chip" :class="{ active: form.difficulty === item }" @click="form.difficulty = item">{{ item }}</button>
              </div>
            </div>
            <div class="review-field review-field--full">
              <label>主线方向</label>
              <div class="review-chip-group">
                <button v-for="item in mainSectorOptions" :key="item" class="review-chip" :class="{ active: form.main_sector.includes(item) }" @click="toggleMulti('main_sector', item)">{{ item }}</button>
              </div>
            </div>
            <div class="review-field review-field--full">
              <label>系统市场摘要</label>
              <div class="review-readonly-box">{{ marketSummary || '请选择上方市场标签后自动生成摘要' }}</div>
            </div>
          </div>
        </section>

        <section class="sub-card">
          <div class="sub-card-head">
            <h3>操作记录</h3>
            <p>快捷按钮直接生成记录。</p>
          </div>
          <div class="review-quick-action-bar">
            <button
              v-for="item in quickOperationButtons"
              :key="item.label"
              class="review-btn review-btn--pill"
              @click="addQuickOperation(item)"
            >
              {{ item.label }}
            </button>
          </div>
          <div class="review-stack-list">
            <div v-for="(item, index) in form.operations" :key="index" class="review-stack-card review-stack-card--operation">
              <div class="review-stack-head">
                <div>
                  <div class="review-stack-title">操作 {{ index + 1 }}</div>
                  <div class="review-stack-subtitle">直接补全股票和判断标签即可。</div>
                </div>
                <button class="review-text-btn" @click="removeOperation(index)">删除</button>
              </div>
              <div class="review-field review-field--full">
                <label>股票名称</label>
                <div class="review-input-shell">
                  <input
                    v-model.trim="item.stock_name"
                    list="review-stock-suggestions"
                    placeholder="直接输入股票名称，联想只做辅助"
                  />
                </div>
              </div>
              <div class="review-operation-grid">
                <div class="review-field review-field--compact">
                  <label>操作类型</label>
                  <div class="review-chip-group review-chip-group--compact">
                    <button v-for="x in actionTypeOptions" :key="x" class="review-chip" :class="{ active: item.action_type === x }" @click="item.action_type = x">{{ x }}</button>
                  </div>
                </div>
                <div class="review-field review-field--compact">
                  <label>原因</label>
                  <div class="review-chip-group review-chip-group--compact">
                    <button v-for="x in reasonOptions" :key="x" class="review-chip" :class="{ active: item.reason === x }" @click="item.reason = x">{{ x }}</button>
                  </div>
                </div>
                <div class="review-field review-field--compact">
                  <label>当时位置</label>
                  <div class="review-chip-group review-chip-group--compact">
                    <button v-for="x in positionLevelOptions" :key="x" class="review-chip" :class="{ active: item.position_level === x }" @click="item.position_level = x">{{ x }}</button>
                  </div>
                </div>
                <div class="review-field review-field--compact">
                  <label>结果评价</label>
                  <div class="review-chip-group review-chip-group--compact">
                    <button v-for="x in resultEvalOptions" :key="x" class="review-chip" :class="{ active: item.result_eval === x }" @click="item.result_eval = x">{{ x }}</button>
                  </div>
                </div>
              </div>
              <div class="review-field review-field--compact">
                <label>错误标签</label>
                <div class="review-chip-group review-chip-group--compact">
                  <button v-for="x in errorTagOptions" :key="x" class="review-chip" :class="{ active: item.error_tags.includes(x) }" @click="toggleErrorTag(item, x)">{{ x }}</button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="sub-card">
          <div class="sub-card-head">
            <h3>持仓判断</h3>
            <p>逐只点选阶段、趋势和处理建议。</p>
          </div>
          <div class="review-stack-list">
            <div v-for="(item, index) in form.position_judges" :key="index" class="review-stack-card">
              <div class="review-stack-head">
                <div>
                  <div class="review-stack-title">{{ item.stock_name || item.stock_code || `持仓判断 ${index + 1}` }}</div>
                  <div class="review-stack-subtitle">{{ item.stock_code || '请选择股票后快速判断' }}</div>
                </div>
              </div>

              <div class="review-field">
                <label>股票名称</label>
                <select :value="item.stock_code" @change="applySnapshotStockToJudge(item, $event.target.value)">
                  <option value="">请选择</option>
                  <option v-for="stock in snapshotStockOptions" :key="stock.stock_code" :value="stock.stock_code">{{ stock.stock_name }} ({{ stock.stock_code }})</option>
                </select>
              </div>
              <div class="review-field review-field--full">
                <label>买入理由</label>
                <input v-model.trim="item.buy_reason" maxlength="120" placeholder="例如：突破平台、业绩拐点、主线加强" />
              </div>
              <div class="review-field review-field--full">
                <label>卖出理由</label>
                <input v-model.trim="item.sell_reason" maxlength="120" placeholder="例如：跌破均线、放量滞涨、逻辑证伪" />
              </div>
              <div class="review-field">
                <label>当前阶段</label>
                <div class="review-chip-group">
                  <button v-for="x in stageOptions" :key="x" class="review-chip" :class="{ active: item.stage === x }" @click="item.stage = x">{{ x }}</button>
                </div>
              </div>
              <div class="review-field">
                <label>趋势</label>
                <div class="review-chip-group">
                  <button v-for="x in trendOptions" :key="x" class="review-chip" :class="{ active: item.trend === x }" @click="item.trend = x">{{ x }}</button>
                </div>
              </div>
              <div class="review-field">
                <label>快速判断</label>
                <div class="review-chip-group review-chip-group--compact review-judge-chip-group">
                  <button
                    v-for="x in quickJudgeButtons"
                    :key="x"
                    class="review-chip"
                    :class="{ active: item.action_advice === x }"
                    @click="setQuickJudge(item, x)"
                  >
                    {{ x }}
                  </button>
                </div>
              </div>
              <div class="review-judge-analysis" v-if="item.system_advice || item.weekly_drop_pct != null">
                <div class="review-judge-analysis__meta">
                  <span class="review-judge-badge" :class="{ danger: item.bear_market_flag }">
                    {{ item.bear_market_flag ? '已触发熊市判定' : '未触发熊市判定' }}
                  </span>
                  <span class="review-judge-weekly-drop">
                    近一周跌幅：{{ item.weekly_drop_pct == null ? '-' : `${Number(item.weekly_drop_pct).toFixed(2)}%` }}
                  </span>
                </div>
                <div class="review-judge-analysis__text">
                  {{ item.system_advice || '保存后会结合近一周行情与买卖理由生成建议' }}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="sub-card">
          <div class="sub-card-head">
            <h3>复盘结论</h3>
            <p>保留必要的一句话总结和明日计划。</p>
          </div>
          <div class="review-form-grid review-form-grid--dense">
            <div class="review-field review-field--full">
              <label>今天最重要的认知</label>
              <input v-model.trim="form.insight" maxlength="80" placeholder="例如：弱市先防守，确认后再出手" />
            </div>
            <div class="review-field">
              <label>今天最大的错误</label>
              <select v-model="form.biggest_error">
                <option value="">请选择</option>
                <option v-for="item in biggestErrorOptions" :key="item" :value="item">{{ item }}</option>
              </select>
            </div>
            <div class="review-field">
              <label>错误补充</label>
              <input v-model.trim="form.biggest_error_note" maxlength="80" placeholder="可选补充一句" />
            </div>
            <div class="review-field review-field--full">
              <label>今天做对的一点</label>
              <div class="review-chip-group">
                <button v-for="item in correctActionOptions" :key="item" class="review-chip" :class="{ active: form.correct_action === item }" @click="form.correct_action = item">{{ item }}</button>
              </div>
            </div>
            <div class="review-field">
              <label>明日预期</label>
              <div class="review-chip-group">
                <button v-for="item in planTypeOptions" :key="item" class="review-chip" :class="{ active: form.plan_type === item }" @click="form.plan_type = item">{{ item }}</button>
              </div>
            </div>
            <div class="review-field">
              <label>仓位策略</label>
              <div class="review-chip-group">
                <button v-for="item in positionStrategyOptions" :key="item" class="review-chip" :class="{ active: form.position_strategy === item }" @click="form.position_strategy = item">{{ item }}</button>
              </div>
            </div>
            <div class="review-field">
              <label>是否允许新开仓</label>
              <div class="review-chip-group">
                <button class="review-chip" :class="{ active: form.allow_new_position }" @click="form.allow_new_position = true">是</button>
                <button class="review-chip" :class="{ active: !form.allow_new_position }" @click="form.allow_new_position = false">否</button>
              </div>
            </div>
            <div class="review-field review-field--full">
              <label>明日重点方向</label>
              <div class="review-chip-group">
                <button v-for="item in mainSectorOptions" :key="item" class="review-chip" :class="{ active: form.focus_sector.includes(item) }" @click="toggleMulti('focus_sector', item)">{{ item }}</button>
              </div>
            </div>
            <div class="review-field review-field--full">
              <label>明日重点股票（最多 3 个）</label>
              <div class="review-chip-group">
                <button v-for="stock in snapshotStockOptions" :key="stock.stock_code" class="review-chip review-chip--stock" :class="{ active: form.focus_stocks.includes(stock.stock_name) }" @click="toggleMulti('focus_stocks', stock.stock_name, 3)">
                  {{ stock.stock_name }}
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
      </div>
    </section>

    <datalist id="review-stock-suggestions">
      <option
        v-for="stock in operationStockSuggestions"
        :key="`${stock.stock_code}-${stock.stock_name}`"
        :value="stock.stock_name"
      />
    </datalist>

    <div
      v-if="isMobile && mobileActionSheetOpen"
      class="bottom-actions-backdrop"
      @click="mobileActionSheetOpen = false"
    ></div>

    <section class="bottom-actions" :class="{ mobile: isMobile, open: !isMobile || mobileActionSheetOpen }">
      <button
        v-if="isMobile"
        type="button"
        class="bottom-actions-pill"
        @click="mobileActionSheetOpen = !mobileActionSheetOpen"
      >
        <span class="bottom-actions-handle"></span>
        <span>{{ mobileActionSheetOpen ? '收起操作面板' : '展开操作面板' }}</span>
      </button>
      <div class="bottom-actions-panel">
        <div v-if="isMobile" class="bottom-actions-grip"></div>
        <button class="btn primary large" :disabled="saving" @click="saveReview">{{ saving ? '保存中...' : '保存复盘' }}</button>
        <button class="btn large" @click="copyReviewSummary">一键复制复盘摘要</button>
        <button class="btn large" @click="copyAiPrompt">生成AI提示词</button>
      </div>
    </section>
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import DailyReviewCalendar from './DailyReviewCalendar.vue'
import PositionLots from './PositionLots.vue'
import {
  REVIEW_REMINDER,
  REVIEW_PRINCIPLES,
  isMobile,
  saving,
  snapshotLoading,
  weekdays,
  form,
  snapshot,
  snapshotSummary,
  latestQuoteDate,
  marketStatusOptions,
  profitEffectOptions,
  marketStyleOptions,
  mainSectorOptions,
  difficultyOptions,
  actionTypeOptions,
  reasonOptions,
  positionLevelOptions,
  resultEvalOptions,
  errorTagOptions,
  stageOptions,
  trendOptions,
  biggestErrorOptions,
  correctActionOptions,
  planTypeOptions,
  positionStrategyOptions,
  quickOperationButtons,
  quickJudgeButtons,
  marketSummary,
  systemAnalysis,
  monthLabel,
  calendarMonthSummary,
  selectedDateTitle,
  calendarDays,
  snapshotStockOptions,
  operationStockSuggestions,
  reviewPortfolioDigest,
  accountOverview,
  tradingCockpitState,
  positionRiskState,
  overallRiskState,
  positionMismatchState,
  actionList,
  actionListLoading,
  actionListInsight,
  capitalAlertState,
  accountOverviewInsight,
  formattedTotalCapital,
  aiPromptText,
  aiResult,
  initializePage,
  selectReviewDate,
  goPrevMonth,
  goNextMonth,
  saveReview,
  addQuickOperation,
  removeOperation,
  toggleMulti,
  toggleErrorTag,
  applySnapshotStockToJudge,
  setQuickJudge,
  copyReviewSummary,
  copyAiPrompt,
  fillAiPromptPreview,
  disposeResponsive
} from './dailyReview.logic'
import './dailyReview.css'

const mobileActionSheetOpen = ref(false)

onMounted(() => {
  initializePage()
})

onUnmounted(() => {
  try { document.body.style.overflow = '' } catch {}
  disposeResponsive()
})

watch(isMobile, (mobile) => {
  mobileActionSheetOpen.value = !mobile
}, { immediate: true })

watch(mobileActionSheetOpen, (open) => {
  if (!isMobile.value) return
  try { document.body.style.overflow = open ? 'hidden' : '' } catch {}
})
</script>
