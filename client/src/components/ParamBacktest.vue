<template>
  <div class="etf-backtest" :class="{ 'is-mobile': isMobile }">
    <!-- 左侧：ETF 选品 + 已保存策略 -->
    <aside class="left">
      <header class="left-head">
        <h3>选择 ETF</h3>
      </header>

      <div class="filters">
        <select v-model="ui.sector" @change="loadEtfs">
          <option value="">全部类别</option>
          <option v-for="s in sectors" :key="s" :value="s">{{ s }}</option>
        </select>
        <input
          v-model.trim="ui.q"
          @input="debouncedLoad"
          placeholder="搜索代码/名称…"
        />
      </div>

      <ul class="etf-list">
        <li
          v-for="it in etfs"
          :key="it.code"
          @click="toggle(it)"
          :class="{ on: pickedCodeSet.has(it.code) }"
        >
          <span class="name">{{ it.name }}</span>
          <span class="code">({{ it.code }})</span>
          <span class="sec" v-if="it.sector">{{ it.sector }}</span>
          <button class="add" @click.stop="toggle(it)">
            {{ pickedCodeSet.has(it.code) ? '✓已选' : '+添加' }}
          </button>
        </li>
        <li v-if="etfs.length===0" class="empty">暂无数据</li>
      </ul>

      <div class="saved">
        <div class="tit">已保存策略（{{ savedStrategies.length }}）</div>
        <ul class="saved-list">
          <li
            v-for="s in savedStrategies"
            :key="s.id"
            @click="onClickSaved(s)"
            :class="{ active: selectedStrategyId===s.id }"
            title="点击加载该策略到右侧"
          >
            <b class="one-line">{{ s.name }}</b>
            <span class="muted one-line">#{{ s.id }} · {{ s.time_version }} · {{ s.created_at }}</span>
          </li>
          <li v-if="!savedStrategies.length" class="empty">暂无</li>
        </ul>
      </div>
    </aside>

    <!-- 右侧：策略表单 -->
    <section class="right">
      <header class="right-head">
        <h3>博士策略</h3>
        <div class="ver-tabs">
          <button
            v-for="v in vers"
            :key="v.k"
            :class="{ on: form.timeVersion===v.k }"
            @click="form.timeVersion=v.k"
          >{{ v.n }}</button>
          <button class="ghost" @click="saveStrategy" :disabled="saving || picked.length===0">
            {{ saving ? '保存中…' : '保存策略' }}
          </button>
          <button class="primary" @click="runPreview" :disabled="loading || picked.length===0">
            {{ loading ? '回测中…' : '立即回测' }}
          </button>
        </div>
      </header>

      <!-- 主栏目 -->
      <div class="panel">
        <div class="panel-hd">主栏目
          <a class="help" href="https://www.ycyflh.com/Help/005.aspx" target="_blank">调仓策略说明</a>
          <a class="help" href="https://www.ycyflh.com/Help/051.aspx" target="_blank">最少持有说明</a>
        </div>

        <div class="row three">
          <label>方向
            <select v-model="form.direction">
              <option value="long">做多</option>
              <option value="short">做空</option>
            </select>
          </label>

          <label>调仓频率
            <select v-model="form.rebalance.freq">
              <option value="daily">每日</option>
              <option value="weekly">每周</option>
              <option value="monthly">每月</option>
            </select>
          </label>

          <label>T 日 / T+1
            <div class="inline">
              <label><input type="radio" value="T"   v-model="form.tMode"> T 日交易</label>
              <label><input type="radio" value="T+1" v-model="form.tMode"> T+1 日交易</label>
            </div>
          </label>
        </div>

        <div class="row three">
          <label v-if="form.rebalance.freq==='weekly'">周 N（1~5）
            <input type="number" v-model.number="form.rebalance.weekDay" min="1" max="5"/>
          </label>
          <label v-if="form.rebalance.freq==='monthly'">每月 N 日
            <input type="number" v-model.number="form.rebalance.monthDay" min="1" max="31"/>
          </label>

          <label>最少持有
            <div class="inline">
              <input class="short" type="number" v-model.number="form.minHold.days" min="1"/>
              <select v-model="form.minHold.unit" class="short">
                <option value="natural">自然日</option>
                <option value="trading">交易日</option>
              </select>
            </div>
          </label>

          <label>空仓持有 ETF
            <input v-model="form.fallbackBond" placeholder="511260（可留空）"/>
          </label>
        </div>
      </div>

      <!-- 交易品种 -->
      <div class="panel">
        <div class="panel-hd">
          交易品种
          <a class="help" href="https://www.ycyflh.com/Help/012.aspx" target="_blank">功能说明</a>
        </div>
        <div class="chips">
          <span v-for="c in picked" :key="c.code" class="chip" @click="remove(c.code)">
            {{ c.name }}（{{ c.code }}）✕
          </span>
          <span v-if="picked.length===0" class="muted">从左侧点击添加 ETF</span>
        </div>
      </div>

      <!-- 大盘择时 -->
      <div class="panel">
        <div class="panel-hd">
          大盘择时
          <a class="help" href="https://www.ycyflh.com/Help/052.aspx" target="_blank">功能说明</a>
        </div>
        <div class="row two">
          <label class="inline">
            <input type="checkbox" v-model="form.timing.enabled"/>
            <span>仅在</span>
            <select v-model="form.timing.index" class="short">
              <option value="000300">沪深300</option>
              <option value="399006">创业板指</option>
              <option value="000001">上证指数</option>
              <option value="000985">中证指数</option>
            </select>
            <span>现价</span>
            <select v-model="form.timing.compare" class="short">
              <option value=">">大于</option><option value="<">小于</option>
            </select>
            <input type="number" class="short" v-model.number="form.timing.maDays" min="5"/> 日均线时开仓
          </label>

          <label class="inline">
            <input type="checkbox" v-model="form.timing.allParticipate"/>
            <span>所有品种参与大盘择时</span>
            <button v-if="!form.timing.allParticipate" class="link" @click="openExcludeDlg">（排除部分品种）</button>
          </label>
        </div>
      </div>

      <!-- 轮动排序 -->
      <div class="panel">
        <div class="panel-hd">
          轮动排序
          <a class="help" href="https://www.ycyflh.com/Help/053.aspx" target="_blank">功能说明</a>
        </div>

        <div class="row three">
          <label>持有第
            <div class="inline">
              <input class="short" type="number" v-model.number="form.ranking.rangeFrom" min="1"/>
              <span>—</span>
              <input class="short" type="number" v-model.number="form.ranking.rangeTo"   min="1"/>
              <span>名</span>
            </div>
          </label>

          <label class="inline" style="margin-top:24px;">
            <input type="checkbox" v-model="form.ranking.forceExitIfRankOut"/>
            <span>排名不符合要求后平仓</span>
          </label>

          <label>Top K
            <input class="short" type="number" v-model.number="form.ranking.topK" min="1"/>
          </label>
        </div>

        <div class="momentum">
          <div class="title">排序依据</div>
          <label v-for="k in [1,2,3,4,5]" :key="k">
            <input type="radio" :value="String(k)" v-model="form.ranking.momentumType" />
            <span>动量{{ k }}</span>
          </label>
        </div>

        <!-- 动量参数（随动量类型切换） -->
        <div class="row three" v-if="form.ranking.momentumType==='1'">
          <label>动量1：现价相对于 N 日前收盘价的涨幅
            <input class="short" type="number" v-model.number="form.momentum.m1.n" min="1"/>
            <a class="help" href="https://www.ycyflh.com/Help/img001.aspx" target="_blank">图示</a>
          </label>
        </div>

        <div class="row three" v-if="form.ranking.momentumType==='2'">
          <label>动量2：现价相对于近 N 日均线的涨幅
            <input class="short" type="number" v-model.number="form.momentum.m2.n" min="1"/>
            <a class="help" href="https://www.ycyflh.com/Help/img002.aspx" target="_blank">图示</a>
          </label>
        </div>

        <div class="row three" v-if="form.ranking.momentumType==='3'">
          <label>动量3：现价相对于 N 日前 M 日均线的涨幅
            <input class="short" type="number" v-model.number="form.momentum.m3.n" min="1"/> 日前，
            <input class="short" type="number" v-model.number="form.momentum.m3.m" min="1"/> 日均线
            <a class="help" href="https://www.ycyflh.com/Help/img003.aspx" target="_blank">图示</a>
          </label>
        </div>

        <div class="row three" v-if="form.ranking.momentumType==='4'">
          <label>动量4：近 N 日均线 相对于 近 M 日均线 的涨幅
            <input class="short" type="number" v-model.number="form.momentum.m4.n" min="1"/> vs
            <input class="short" type="number" v-model.number="form.momentum.m4.m" min="1"/>
            <a class="help" href="https://www.ycyflh.com/Help/img004.aspx" target="_blank">图示</a>
          </label>
        </div>

        <div class="row three" v-if="form.ranking.momentumType==='5'">
          <label>动量5：近 N 日均线 相对于 N 日前 M 日均线 的涨幅
            <input class="short" type="number" v-model.number="form.momentum.m5.n" min="1"/> vs
            <input class="short" type="number" v-model.number="form.momentum.m5.m" min="1"/>，
            N 日前：
            <input class="short" type="number" v-model.number="form.momentum.m5.A" min="1"/>
            <a class="help" href="https://www.ycyflh.com/Help/img005.aspx" target="_blank">图示</a>
          </label>
        </div>
      </div>

      <!-- 交易条件 -->
      <div class="panel">
        <div class="panel-hd">
          交易条件
          <a class="help" href="https://www.ycyflh.com/Help/011.aspx" target="_blank">功能说明</a>
        </div>

        <!-- 模式三选一 -->
        <div class="trade-mode">
          <label><input type="radio" value="split" v-model="form.tradeMode"> 持仓时仅判断平仓；空仓时仅判断开仓</label>
          <label><input type="radio" value="mutex" v-model="form.tradeMode"> 符合平仓时不开仓；符合开仓时不平仓</label>
          <label><input type="radio" value="both"  v-model="form.tradeMode"> 同时判断（均满足才执行）</label>
        </div>

        <!-- 开仓条件列表 -->
        <div class="cond-group">
          <div class="cond-hd">开仓条件</div>
          <div class="conds">
            <div class="cond" v-for="(c,i) in form.openConds" :key="'o-'+i">
              <span class="one-line">{{ labelOf(c) }}</span>
              <div class="row-actions">
                <button type="button" class="link"
                        @click.stop.prevent="openCondDialog('open', i)">修改</button>
                <button type="button" class="link"
                        @click.stop.prevent="removeCond('open', i)">删除</button>
              </div>
            </div>
            <button type="button" class="link"
                    @click.stop.prevent="openCondDialog('open', -1)">+ 添加</button>
          </div>
        </div>

        <!-- 平仓条件列表 -->
        <div class="cond-group">
          <div class="cond-hd">平仓条件</div>
          <div class="conds">
            <div class="cond" v-for="(c,i) in form.closeConds" :key="'c-'+i">
              <span class="one-line">{{ labelOf(c) }}</span>
              <div class="row-actions">
                <button type="button" class="link"
                        @click.stop.prevent="openCondDialog('close', i)">修改</button>
                <button type="button" class="link"
                        @click.stop.prevent="removeCond('close', i)">删除</button>
              </div>
            </div>
            <button type="button" class="link"
                    @click.stop.prevent="openCondDialog('close', -1)">+ 添加</button>
          </div>
        </div>

        <!-- 成本/滑点 -->
        <div class="row three">
          <label>成本(bps)<input type="number" v-model.number="form.costBps" min="0"/></label>
          <label>滑点(bps)<input type="number" v-model.number="form.slipBps" min="0"/></label>
        </div>
      </div>

      <!-- 回测预览 -->
      <section v-if="preview" class="preview">
        <div class="cards">
          <div class="card"><span>最近1月</span><b>{{ pct(preview.panel?.stats?.recent1m ?? 0) }}</b></div>
          <div class="card"><span>季度</span><b>{{ pct(preview.panel?.stats?.recentQ  ?? 0) }}</b></div>
          <div class="card"><span>半年</span><b>{{ pct(preview.panel?.stats?.recentH  ?? 0) }}</b></div>
          <div class="card"><span>一年</span><b>{{ pct(preview.panel?.stats?.recent1y ?? 0) }}</b></div>
          <div class="card"><span>总收益</span><b>{{ pct(preview.panel?.stats?.total    ?? 0) }}</b></div>
          <div class="card"><span>年化</span><b>{{ pct(preview.panel?.stats?.annual   ?? 0) }}</b></div>
          <div class="card"><span>最大回撤</span><b>{{ pct(preview.panel?.stats?.maxDD   ?? 0) }}</b></div>
        </div>

        <div ref="chartRef" class="chart"></div>
      </section>
    </section>

    <!-- 条件编辑弹窗 -->
    <div v-if="uiDlg.open" class="dlg-mask" @click.self="closeCondDialog">
      <div class="dlg">
        <div class="dlg-hd">
          <div class="dlg-title">编辑条件</div>
          <button class="dlg-close" @click="closeCondDialog">✕</button>
        </div>
        <div class="dlg-body">
          <label>条件类型
            <select v-model="uiDlg.model.key" @change="onTypeChange">
              <option v-for="t in CONDITION_TYPES" :key="t.key" :value="t.key">{{ t.label }}</option>
            </select>
          </label>

          <div class="row three" style="margin-top:8px;">
            <label>比较
              <select v-model="uiDlg.model.params.op">
                <option value="gt">大于</option><option value="lt">小于</option>
              </select>
            </label>

            <label v-if="hasN(uiDlg.model.key)">N
              <input type="number" v-model.number="uiDlg.model.params.n" min="1"/>
            </label>

            <label v-if="hasM(uiDlg.model.key)">M
              <input type="number" v-model.number="uiDlg.model.params.m" min="1"/>
            </label>

            <label v-if="hasA(uiDlg.model.key)">A（日）
              <input type="number" v-model.number="uiDlg.model.params.A" min="1"/>
            </label>

            <label v-if="uiDlg.model.key==='close_vs_extreme_pct'">极值
              <select v-model="uiDlg.model.params.which">
                <option value="high">高点</option><option value="low">低点</option>
              </select>
            </label>

            <label v-if="hasX(uiDlg.model.key)">x（%）
              <input type="number" v-model.number="uiDlg.model.params.x" step="0.1"/>
            </label>
          </div>
        </div>
        <div class="dlg-ft">
          <button class="primary" @click="saveCondDialog">确定</button>
          <button class="ghost" @click="closeCondDialog">取消</button>
        </div>
      </div>
    </div>

    <!-- 择时排除弹窗 -->
    <div v-if="uiExclude.open" class="dlg-mask" @click.self="closeExcludeDlg">
      <div class="dlg">
        <div class="dlg-hd">
          <div class="dlg-title">排除不参与大盘择时的品种</div>
          <button class="dlg-close" @click="closeExcludeDlg">✕</button>
        </div>
        <div class="dlg-body">
          <div class="chips">
            <span v-for="c in picked" :key="c.code"
                  class="chip" :class="{ off: excludeSet.has(c.code) }"
                  @click="toggleExclude(c.code)">
              {{ c.name }}（{{ c.code }}）{{ excludeSet.has(c.code) ? '（不参与）' : '' }}
            </span>
            <span v-if="picked.length===0" class="muted">暂无已选</span>
          </div>
        </div>
        <div class="dlg-ft">
          <button class="primary" @click="closeExcludeDlg">完成</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import './paramBacktest.css'
import {
  // 左侧
  isMobile, ui, sectors, etfs, picked, pickedCodeSet,
  savedStrategies, onClickSaved, selectedStrategyId,
  loadEtfs, debouncedLoad, toggle, remove,
  // 右侧表单
  vers, form, CONDITION_TYPES,
  labelOf, hasN, hasM, hasA, hasX,
  openCondDialog, closeCondDialog, saveCondDialog, uiDlg,
  removeCond,
  openExcludeDlg, closeExcludeDlg, toggleExclude, uiExclude, excludeSet,
  // 行为
  loading, saving, preview, pct, chartRef, runPreview, saveStrategy,
  onMountedInit, onBeforeUnmountClean
} from './paramBacktest.logic.js'

onMountedInit()
onBeforeUnmountClean()
</script>
