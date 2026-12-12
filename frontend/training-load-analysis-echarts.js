import { radarTooltipHtml } from './dashboard-radar-presentation.js';
import { radarLineStyles, validRadarStyleKey } from './dashboard-radar-style.js';
import {dashboardDisclosureOpen} from './training-load-dashboard-disclosures.js';
let libraryPromise;

function loadLibrary() {
  libraryPromise ??= import("./vendor/echarts/echarts-6.1.0.min.mjs").catch(error => {
    libraryPromise = null;
    throw error;
  });
  return libraryPromise;
}

export function registerDashboardChartElement(scope = globalThis, loader = loadLibrary) {
  if (!scope.customElements || scope.customElements.get("optimove-dashboard-chart")) return;
  class DashboardChart extends scope.HTMLElement {
    static get observedAttributes() { return ['data-chart']; }
    attributeChangedCallback(_, previous, current) {
      if (previous !== current && this.isConnected) this.redraw?.();
    }

    connectedCallback() {
      const generation = this.generation = (this.generation || 0) + 1;
      void this.mount(generation);
    }

    async mount(generation) {
      let chart;
      try {
        const library = await loader();
        if (!this.isConnected || generation !== this.generation) return;
        let rendered;
        const container = this.querySelector(".tl-analysis-echarts");
        const draw = () => {
          if (!this.isConnected || generation !== this.generation || !container.clientWidth || !container.clientHeight) return;
          try {
            const config = this.getAttribute("data-chart");
            if (chart && rendered === config) chart.resize();
            else {
              const plot = JSON.parse(config);
              if (chart) {
                for (const type of ['legendselectchanged','click','datazoom']) chart.off?.(type);
                this.clearControls();
              } else chart = this.chart = library.init(container, null, { renderer: "svg" });
              if (plot.radarTooltipLabels) {
                Object.assign(plot.option.tooltip, {
                  renderMode: 'html', confine: true,
                  formatter: entry => radarTooltipHtml(plot.radarTooltipLabels, entry, plot.precision),
                });
              } else {
                plot.option.tooltip.valueFormatter = value => typeof value === "number" && !Number.isInteger(value) ? value.toFixed(plot.precision) : String(value);
              }
              if (plot.shortDateAxis || plot.shortDateCategoryAxis) {
                // Full category dates stay available in tooltips; shorten only axis labels.
                const dateAxis=plot.shortDateCategoryAxis==='y'?plot.option.yAxis:plot.option.xAxis;
                dateAxis.axisLabel??={};
                dateAxis.axisLabel.formatter = value => /^\d{2}\.\d{2}\.\d{4}$/.test(value) ? value.slice(0, 6) : value;
              }
              chart.setOption(plot.option, { notMerge: true });
              this.mountControls(plot,chart);
              if (plot.radarLegend) this.mountRadarLegend(plot.option.series[0].data, chart);
              rendered = config;
            }
          } catch {
            this.showFailure();
          }
        };
        this.redraw = draw;
        if (scope.ResizeObserver) {
          this.observer = new scope.ResizeObserver(draw);
          this.observer.observe(container);
        } else {
          this.resize = draw;
          scope.addEventListener("resize", draw);
        }
        draw();
      } catch {
        if (this.isConnected && generation === this.generation) this.showFailure();
      }
    }

    mountControls(plot,chart){
      const settings=plot.interactions??{},widgetId=this.closest('[data-analysis-widget-id]')?.dataset.analysisWidgetId;
      const controls=scope.document.createElement('details');controls.className='tl-chart-controls';controls.dataset.dashboardDisclosure='controls';
      if(widgetId)controls.dataset.widgetId=widgetId;controls.open=dashboardDisclosureOpen(widgetId,'controls',true);
      const summary=scope.document.createElement('summary');summary.textContent='Chart controls';controls.append(summary);
      const addButton=(label,handler)=>{const button=scope.document.createElement('button');button.type='button';button.className='plain-button compact-button';button.textContent=label;button.addEventListener('click',()=>{if(this.isConnected&&this.chart===chart)handler()});controls.append(button);return button;};
      if(plot.option.legend?.show&&settings.legend?.toggle!==false)addButton('Show all series',()=>chart.dispatchAction?.({type:'legendAllSelect'}));
      if(plot.zoomDates?.length){
        addButton('Reset zoom',()=>chart.dispatchAction?.({type:'dataZoom',start:0,end:100}));
        if(widgetId&&settings.zoom?.applyPeriodAction&&Number.isInteger(plot.interactionGeneration)){
          const apply=addButton('Apply selected period',()=>{});apply.disabled=true;apply.dataset.action='training-load-analysis-chart-period';apply.dataset.widgetId=widgetId;apply.dataset.boundPeriod=JSON.stringify(plot.period);apply.dataset.boundGeneration=String(plot.interactionGeneration);
          chart.on?.('datazoom',event=>{
            const change=event.batch?.[0]??event,n=plot.zoomDates.length;
            const first=Number.isFinite(change.startValue)?change.startValue:Math.floor((change.start??0)*(n-1)/100);
            const last=Number.isFinite(change.endValue)?change.endValue:Math.ceil((change.end??100)*(n-1)/100);
            apply.dataset.dateFrom=plot.zoomDates[Math.max(0,Math.min(n-1,first))];apply.dataset.dateTo=plot.zoomDates[Math.max(0,Math.min(n-1,last))];apply.disabled=false;
          });
        }
      }
      if(controls.children.length>1)this.append(controls);
      if(settings.pointSelection?.mode==='details'||plot.bucketKeys?.length)chart.on?.('click',event=>{
        if(!this.isConnected||this.chart!==chart||event.componentType!=='series')return;
        let details=this.querySelector('.tl-chart-point');if(!details){details=scope.document.createElement('details');details.className='tl-chart-point';details.dataset.dashboardDisclosure='point';if(widgetId)details.dataset.widgetId=widgetId;const title=scope.document.createElement('summary');title.textContent='Selected point details';details.append(title,scope.document.createElement('p'));this.append(details);}
        const values=Array.isArray(event.value)?event.value:[event.value];
        details.querySelector('p').textContent=[event.seriesName,event.name,...values.filter(value=>typeof value==='number'&&Number.isFinite(value)).map(value=>Number.isInteger(value)?String(value):value.toFixed(plot.precision))].filter(Boolean).join(' · ');details.open=true;
        const bucketIndex=event.seriesType==='heatmap'?values[0]:event.dataIndex;
        const day=plot.bucketKeys?.[bucketIndex];
        details.querySelector('[data-action="training-load-analysis-chart-day"]')?.remove();
        if(day&&widgetId&&Number.isInteger(plot.interactionGeneration)){
          const filter=scope.document.createElement('button');filter.type='button';
          filter.className='plain-button compact-button';filter.textContent='Filter dashboard to this day';
          Object.assign(filter.dataset,{action:'training-load-analysis-chart-day',widgetId,dateFrom:day,boundGeneration:String(plot.interactionGeneration)});
          details.append(filter);
        }
      });
    }

    mountRadarLegend(series, chart) {
      const legend = scope.document.createElement('div');
      legend.className = 'tl-radar-series-legend';
      legend.setAttribute('role','group');
      legend.setAttribute('aria-label','Radar legend');
      const buttons = new Map();
      const widget = this.closest("[data-radar-editable][data-analysis-widget-id]");
      const update = () => {
        const selected = chart.getOption().legend[0].selected ?? {};
        for (const [name, button] of buttons) button.setAttribute('aria-pressed', String(selected[name] !== false));
      };
      for (const datum of series) {
        const button = scope.document.createElement('button');
        button.type = 'button';
        button.className = 'plain-button compact-button tl-radar-series-button';
        const swatch = scope.document.createElement('span');
        swatch.className = 'tl-radar-line-swatch';
        swatch.setAttribute('aria-hidden','true');
        swatch.style.borderTop = '2px ' + datum.lineStyle.type + ' ' + datum.lineStyle.color;
        button.append(swatch, scope.document.createTextNode(datum.name));
        button.addEventListener('click', () => {
          if (!this.isConnected || this.chart !== chart) return;
          chart.dispatchAction({ type:'legendToggleSelect', name:datum.name });
          update();
        });
        buttons.set(datum.name, button);
        const entry = scope.document.createElement('div');
        entry.className = 'tl-radar-legend-entry';
        entry.append(button);
        if (widget && validRadarStyleKey(datum.styleKey)) {
          const pencil = scope.document.createElement('button');
          pencil.type = 'button';
          pencil.className = 'plain-button icon-button tl-radar-series-edit';
          pencil.textContent = '✎';
          pencil.dataset.radarStyleKey = datum.styleKey;
          pencil.setAttribute('aria-label', 'Edit line style: ' + datum.name);
          pencil.setAttribute('aria-haspopup', 'dialog');
          pencil.addEventListener('click', () => this.openRadarStyleEditor(widget.dataset.analysisWidgetId, datum, pencil));
          entry.append(pencil);
        }
        legend.append(entry);
      }
      this.radarLegend = series;
      chart.on('legendselectchanged', update);
      update();
      this.append(legend);
      const fallback = widget?.querySelector('[data-radar-return-focus]');
      if (!fallback) return;
      const key = fallback.dataset.radarReturnFocus;
      delete fallback.dataset.radarReturnFocus;
      if (scope.document.activeElement === fallback) [...legend.querySelectorAll('.tl-radar-series-edit')]
        .find(pencil => pencil.dataset.radarStyleKey === key)?.focus({preventScroll:true});
    }

    openRadarStyleEditor(widgetId, datum, trigger) {
      if (this.radarStyleDialog?.open) return;
      const make = (tag, text) => {
        const element = scope.document.createElement(tag);
        if (text) element.textContent = text;
        return element;
      };
      const dialog = this.radarStyleDialog = make('dialog');
      dialog.className = 'tl-radar-style-dialog';
      dialog.setAttribute('aria-label', 'Line style: ' + datum.name);
      const heading = make('h3', datum.name);
      const color = make('input');
      color.type = 'color';
      color.value = datum.lineStyle.color;
      const kind = make('select');
      for (const value of radarLineStyles) {
        const option = make('option', value[0].toUpperCase() + value.slice(1));
        option.value = value;
        kind.append(option);
      }
      kind.value = datum.lineStyle.type;
      const colorLabel = make('label', 'Color');
      colorLabel.append(color);
      const kindLabel = make('label', 'Line style');
      kindLabel.append(kind);
      const error = make('p');
      error.setAttribute('role','alert');
      const controls = make('div');
      controls.className = 'tl-radar-style-actions';
      const button = (label, listener) => {
        const el = make('button', label);
        el.type = 'button'; el.className = 'plain-button compact-button';
        el.addEventListener('click', listener);
        controls.append(el);
        return el;
      };
      button('Cancel', () => dialog.close());
      const save = (label, reset) => {
        const el = button(label, () => {
          el.dataset.radarColor = color.value;
          el.dataset.radarLine = kind.value;
        });
        Object.assign(el.dataset, { action:'training-load-analysis-radar-style-save', widgetId,
          radarKey:datum.styleKey, radarReset:String(reset) });
      };
      save('Use default', true);
      save('Save style', false);
      dialog.append(heading);
      if (datum.styleKey.startsWith('component-')) dialog.append(make('p', 'Applies to component ' + datum.styleKey.slice(10) + ' in this widget.'));
      dialog.append(colorLabel, kindLabel, error, controls);
      this.append(dialog);
      dialog.addEventListener('close', () => { dialog.remove(); this.radarStyleDialog = null; trigger.focus(); }, { once:true });
      dialog.showModal();
    }

    printLegend(){
      const options=this.chart?.getOption?.();
      const legend=options?.legend?.[0];
      if(!legend)return [];
      const selected=legend.selected??{};
      if (this.radarLegend) return this.radarLegend.filter(item=>selected[item.name]!==false).map(item=>({
        name:item.name, color:item.lineStyle.color, lineStyle:item.lineStyle.type,
      }));
      if (!legend.show) return [];
      return (options.series??[]).map((series,index)=>({name:series.name,color:this.chart.getVisual?.({seriesIndex:index},'color')??'#002d9c'})).filter(item=>selected[item.name]!==false);
    }

    printSvg(){
      const url=this.chart?.getDataURL?.({type:'svg',excludeComponents:['dataZoom','toolbox','legend']});
      if(url?.startsWith('data:image/svg+xml'))return decodeURIComponent(url.slice(url.indexOf(',')+1));
      return this.querySelector('svg')?.outerHTML??null;
    }

    showFailure() {
      this.release();
      const message = this.querySelector(".tl-analysis-chart-failure");
      if (message) message.hidden = false;
      const container = this.querySelector(".tl-analysis-echarts");
      if (container) container.hidden = true;
    }

    clearControls() {
      this.querySelector(".tl-chart-controls")?.remove();
      this.querySelector(".tl-chart-point")?.remove();
      this.querySelector(".tl-radar-series-legend")?.remove();
      this.radarLegend = null;
      this.radarStyleDialog?.remove();
      this.radarStyleDialog = null;
    }

    release() {
      this.redraw = null;
      this.observer?.disconnect();
      this.observer = null;
      if (this.resize) scope.removeEventListener("resize", this.resize);
      this.resize = null;
      this.clearControls();
      this.chart?.dispose();
      this.chart = null;
    }

    disconnectedCallback() {
      this.generation = (this.generation || 0) + 1;
      this.release();
    }
  }
  scope.customElements.define("optimove-dashboard-chart", DashboardChart);
}

registerDashboardChartElement();
