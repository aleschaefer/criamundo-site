import { renderRadar } from './finance-radar.js?v=10';
import { validateMonitor, monitorChangePercent } from './finance-monitor.mjs?v=3';
import { showSaleSimulation } from './finance-sale-preview.js?v=5';
import { importMarketData } from './finance-market-import.mjs?v=4';
import { confirmQuantityImport, confirmAveragePriceImport } from './finance-quantity-preview.js?v=3';
import { priceDifferencePercent, matchesPriceFilter, fixedIncomeReturn } from './finance-price-comparison.mjs?v=2';
import { readRicoQuantitiesPdf } from './finance-quantity-import.js?v=3';
import { quantityUpdatesForAssets } from './finance-quantity-import-model.mjs';
import { consolidateAssets, assetGroupSummary } from './finance-consolidation.mjs?v=2';
import { ASSET_TYPES as types, ASSET_SUBTYPES as subtypes, SUBTYPES_BY_TYPE, hasIncome, hasCurrentPrice } from './finance-types.mjs';
import { todayInSaoPaulo, formatTransactionDate } from './finance-date.mjs';
import { calculateYields } from './finance-yield.mjs';
import { assetAllocation } from './finance-allocation.mjs?v=3';
import { readB3AssetsPdf } from './finance-asset-import.js?v=5';
import { readRicoAveragePricesPdf } from './finance-average-price-import.js?v=4';
import { assetValueDifference, financeOverviewTotals, financeMonthlyYields } from './finance-overview.mjs?v=6';
import { fetchJsonWithTimeout } from './finance-http.mjs?v=1';
import { preferredSimilarAssets, similarSymbolKey, valuesForSimilarAssets } from './finance-similar-assets.mjs?v=1';

(() => {
  const $ = (selector) => document.querySelector(selector);
  const section = $('#finance-section');
  const assetForm = $('#finance-asset');
  const transactionForm = $('#finance-transaction');
  const assetImportForm = $('#finance-asset-import');
  const monitorForm = $('#finance-monitor');
  let monitorId = crypto.randomUUID();
  const status = $('#finance-status');
  const money = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  const yieldPercent = value => Number.isFinite(value) ? new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 5 }).format(value) + '%' : '—';
  const incomeMoney = value => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 5, maximumFractionDigits: 5 }).format(value);
  const quantity = (value) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(value);
  const currentAssetTotal = asset => Math.round(Number(asset.quantity) * Number(asset.currentPrice) * 100) / 100;
  const returnPercent = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  function fixedAppreciation(asset) {
    const result = fixedIncomeReturn(asset);
    if (!result) return '-';
    const { change, monthly } = result;
    const total = returnPercent.format(change) + '%';
    return monthly == null ? total : total + ' · ' + returnPercent.format(monthly) + '% a.m.';
  }
  let assetRequestId = crypto.randomUUID();
  let transactionRequestId = crypto.randomUUID();
  let selectedAssetType = null;
  let selectedOwner = '';
  let editingAsset = null;
  let editingTransaction = null;
  let data = null;
  let busy = false;
  let generation = 0;
  let radar = null;
  let importedAssets = [];
  let assetGroupToReopen = null;
  const undefinedAveragePriceAssetIds = new Set();
  const assetSortOrders = new Map();
  const assetPriceFilters = new Map();
  function message(text, error = false) {
    status.textContent = text;
    status.className = `save-status${error ? ' is-error' : ''}`;
  }
  function controls() {
    [assetForm, transactionForm, assetImportForm, monitorForm].forEach(form => {
      for (const input of form.elements) input.disabled = busy || !data;
    });
    marketFields();
    assetForm.elements.subType.disabled = busy || !data || assetForm.elements.assetType.value === '3';
    transactionControls();
    $('#finance-refresh').disabled = busy;
    $('#finance-radar-refresh').disabled = busy || !data || Boolean(radar?.pending);
    section.querySelectorAll('.finance-market-import, .finance-import-choice, .finance-import-button, [data-record-action], [data-finance-view], [data-filter-type], .finance-income-batch, .finance-current-price-batch, .finance-minimum-price-batch, .finance-average-price-import, #finance-filter-clear, #finance-print-pdf, #finance-assets-delete, #finance-assets-select-all, .finance-asset-select').forEach(control => { control.disabled = busy || control.dataset.locked === 'true'; });
  }
  function view(name) {
    $('#finance-monitor-view').hidden = name !== 'monitor';
    assetForm.hidden = name !== 'asset';
    transactionForm.hidden = name !== 'transaction';
    assetImportForm.hidden = name !== 'import-assets';
    $('#finance-assets-view').hidden = name !== 'assets';
    $('#finance-overview').hidden = name !== 'overview';
    document.querySelectorAll('[data-finance-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.financeView === name)));
  }
  function clearAssetImport() {
    importedAssets = [];
    assetImportForm.reset();
    $('#finance-asset-import-items').replaceChildren();
    $('#finance-asset-import-preview').hidden = true;
    $('#finance-asset-import-confirm').hidden = true;
    $('#finance-asset-import-progress').hidden = true;
    $('#finance-asset-import-empty').hidden = false;
    $('#finance-asset-import-empty').textContent = 'Selecione o extrato em PDF para iniciar.';
  }
  function importInput(type, value, field, attributes = {}) {
    const input = document.createElement('input'); input.type = type; input.value = value; input.dataset.field = field;
    Object.entries(attributes).forEach(([key, item]) => input.setAttribute(key, item));
    return input;
  }
  function renderAssetImport() {
    const body = $('#finance-asset-import-items'); body.replaceChildren();
    for (const [index, item] of importedAssets.entries()) {
      const tr = document.createElement('tr'); tr.dataset.index = index;
      const selected = importInput('checkbox', '', 'selected'); selected.checked = true;
      const existing = data?.assets.some(asset =>
        asset.owner === assetImportForm.elements.owner.value && ((asset.symbol === item.symbol && asset.name === item.name) ||
        (asset.name === item.name && asset.assetType === item.assetType && asset.subType === item.subType)));
      const cells = [selected, String(item.page), assetImportForm.elements.owner.value, importInput('text', item.symbol, 'symbol', { maxlength: '7', required: '' }), importInput('text', item.name, 'name', { maxlength: '30', required: '' }), types[item.assetType], subtypes[item.subType], importInput('number', item.quantity, 'quantity', { min: '0', max: '2147483647', step: '1', required: '' }), importInput('number', item.currentPrice.toFixed(2), 'currentPrice', { min: '0', max: '999999.99', step: '0.01', required: '' }), importInput('number', item.total.toFixed(2), 'total', { min: '0', max: '99999999.99', step: '0.01', required: '' }), existing ? 'Atualizar' : 'Novo'];
      for (const value of cells) { const td = document.createElement('td'); value instanceof Node ? td.append(value) : td.textContent = value; tr.append(td); }
      body.append(tr);
    }
    $('#finance-asset-import-preview').hidden = !importedAssets.length;
    $('#finance-asset-import-confirm').hidden = !importedAssets.length;
    $('#finance-asset-import-empty').hidden = Boolean(importedAssets.length);
  }
  function row(target, values, kind, record) {
    const tr = document.createElement('tr');
    values.forEach(value => { const td = document.createElement('td'); td.textContent = value; tr.append(td); });
    const actions = document.createElement('td');
    const buttons = document.createElement('div'); buttons.className = 'finance-row-actions';
    if (record.members) {
      for (const owner of [...new Set(record.members.map(asset => asset.owner))]) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'button button-secondary';
        button.textContent = `Ver ${owner}`;
        button.addEventListener('click', () => {
          selectedOwner = owner; $('#finance-owner-filter').value = owner;
          assetGroupToReopen = { owner, assetType: record.assetType, subType: record.subType }; render();
        });
        buttons.append(button);
      }
    } else (kind === 'transaction' && record.operation === 'VENDA' ? [] : ['edit', 'delete']).forEach(action => {
      const button = document.createElement('button'); button.type = 'button';
      button.className = `button ${action === 'delete' ? 'button-danger' : 'button-secondary'}`;
      button.textContent = action === 'edit' ? 'Editar' : 'Excluir';
      button.dataset.recordAction = action; button.dataset.kind = kind; button.dataset.id = record.id;
      button.setAttribute('aria-label', `${button.textContent} ${kind === 'asset' ? 'ativo' : 'transação de'} ${record.name}`);
      button.disabled = busy;
      buttons.append(button);
    });
    actions.append(buttons); tr.append(actions); target.append(tr);
  }
  function renderAssetGroups(assets) {
    const container = $('#finance-asset-groups'); container.replaceChildren();
    const groups = new Map();
    const ownerGroups = new Map();
    const owner = selectedOwner || 'Todos';
    for (const asset of assets) {
      const key = `${asset.assetType}\u0000${asset.subType}`;
      if (!groups.has(key)) groups.set(key, { owner, assetType: asset.assetType, subType: asset.subType, assets: [] });
      groups.get(key).assets.push(asset);
    }
    if (assets.length) {
      const ownerDetails = document.createElement('details'); ownerDetails.className = 'finance-owner-group';
      ownerDetails.open = Boolean(assetGroupToReopen);
      const ownerSummary = document.createElement('summary');
      ownerSummary.textContent = `${owner === 'Todos' ? 'Todos · Ale e Ana' : owner} (${(selectedOwner ? assets : consolidateAssets(assets)).length} ativos)`;
      const ownerContent = document.createElement('div'); ownerContent.className = 'finance-owner-group-content';
      ownerDetails.append(ownerSummary, ownerContent); container.append(ownerDetails); ownerGroups.set(owner, ownerContent);
    }
    for (const group of groups.values()) {
      const displayAssets = selectedOwner ? group.assets : consolidateAssets(group.assets);
      const details = document.createElement('details'); details.className = 'finance-asset-group';
      details.open = (group.owner === 'Todos' || assetGroupToReopen?.owner === group.owner) && assetGroupToReopen?.assetType === group.assetType && assetGroupToReopen?.subType === group.subType;
      const summary = document.createElement('summary');
      const summaryLabel = document.createElement('span'); summaryLabel.textContent = `${types[group.assetType]} · ${subtypes[group.subType]} (${displayAssets.length})`;
      summary.append(summaryLabel);
      if (group.assetType === 1 && [1, 2].includes(group.subType)) {
        const totals = assetGroupSummary(group.assets);
        const indicators = document.createElement('span'); indicators.className = 'finance-group-totals';
        for (const [label, value, hint] of [
          [group.subType === 1 ? 'Rend. Atual (mensal)' : 'Rend. Atual (total)', money(group.subType === 1 ? totals.income / 12 : totals.income), group.subType === 1 ? 'Rendimento anual total dividido por 12: média mensal estimada.' : 'Soma do rendimento por ativo multiplicado pela quantidade.'],
          ['DY médio (%)', yieldPercent(group.subType === 1 && totals.averageDy !== null ? totals.averageDy / 12 : totals.averageDy), group.subType === 1 ? 'DY médio mensal: rendimento anual total dividido por 12 e pelo valor total a preço médio.' : 'Rendimento total dividido pelo valor total a preço médio.'],
          ['Valor total', money(totals.averageValue), 'Soma das quantidades multiplicadas pelos preços médios.']
        ]) {
          const indicator = document.createElement('span'); indicator.className = 'finance-group-total'; indicator.title = hint;
          const caption = document.createElement('span'); caption.textContent = label;
          const amount = document.createElement('strong'); amount.textContent = value;
          indicator.append(caption, amount); indicators.append(indicator);
        }
        summary.append(indicators);
      }
      if (group.assetType === 2) {
        const indicators = document.createElement('span'); indicators.className = 'finance-group-totals';
        const indicator = document.createElement('span'); indicator.className = 'finance-group-total';
        const caption = document.createElement('span'); caption.textContent = 'Valor total';
        const amount = document.createElement('strong');
        amount.textContent = money(group.assets.reduce((sum, asset) => sum + Math.round(currentAssetTotal(asset) * 100), 0) / 100);
        indicator.append(caption, amount); indicators.append(indicator); summary.append(indicators);
      }
      let importControls = null;
      if (group.assetType === 1 && [1, 2].includes(group.subType)) {
        importControls = document.createElement('span'); importControls.className = 'finance-import-controls';
        const importChoice = document.createElement('select'); importChoice.className = 'finance-import-choice';
        importChoice.setAttribute('aria-label', 'Dados para importar');
        for (const [value, label] of [['average', 'Preços médios']]) {
          const option = document.createElement('option'); option.value = value; option.textContent = label; importChoice.append(option);
        }
        if (['Ale', 'Ana'].includes(selectedOwner)) {
          const option = document.createElement('option'); option.value = 'quantity'; option.textContent = 'Quantidades'; importChoice.append(option);
        }
        const importButton = document.createElement('button'); importButton.type = 'button'; importButton.className = 'button button-secondary finance-import-button'; importButton.textContent = 'Importar';
        const importPrices = importButton;
        const fileInput = document.createElement('input'); fileInput.type = 'file'; fileInput.accept = '.pdf,application/pdf'; fileInput.hidden = true;
        fileInput.addEventListener('click', event => event.stopPropagation());
        fileInput.addEventListener('change', async event => {
          event.stopPropagation(); const file = fileInput.files?.[0]; if (!file || busy) return;
          busy = true; controls(); importPrices.textContent = 'Lendo PDF…';
          try {
            const recognized = await readRicoAveragePricesPdf(file);
            const bySymbol = new Map(recognized.filter(item => Number.isFinite(item.averagePrice)).map(item => [item.symbol, item.averagePrice]));
            const byAsset = valuesForSimilarAssets(group.assets, bySymbol);
            const updates = group.assets.filter(asset => byAsset.has(asset.id)).map(asset => ({ id: asset.id, revision: asset.revision, averagePrice: byAsset.get(asset.id) }));
            const undefinedFamilies = new Set(recognized.filter(item => item.undefined).map(item => similarSymbolKey(item.symbol)));
            group.assets.forEach(asset => {
              undefinedAveragePriceAssetIds.delete(asset.id);
              if (undefinedFamilies.has(similarSymbolKey(asset.symbol))) undefinedAveragePriceAssetIds.add(asset.id);
            });
            render();
            if (!updates.length) throw new Error(`Nenhum preço médio do PDF corresponde aos ativos de ${group.owner} · ${subtypes[group.subType]}.`);
            if (!await confirmAveragePriceImport({ owner: group.owner, subtype: subtypes[group.subType], assets: group.assets, updates, filename: file.name, undefinedIds: undefinedAveragePriceAssetIds })) {
              message('Importação de preços médios cancelada.'); return;
            }
            importPrices.textContent = `Salvando ${updates.length}…`;
            const { response, result } = await fetchJsonWithTimeout('/api/admin/finance', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ type: 'asset-average-price-batch', items: updates }) });
            if (!response.ok) throw new Error(result.error || 'Não foi possível salvar os preços médios.');
            const summary = pdfImportSummary('Preços médios', group, updates, result.assets, 'averagePrice');
            data = result; render(); message('Importação concluída. Consulte o resumo.'); alert(summary);
          } catch (error) { message(error.message || 'Não foi possível importar os preços médios.', true); }
          finally { fileInput.value = ''; busy = false; controls(); importPrices.textContent = 'Importar'; }
        });
        const importMarketButton = document.createElement('button'); importMarketButton.type = 'button';
        importMarketButton.className = 'button button-secondary finance-market-import';
        importMarketButton.textContent = 'Importar mínimos/atuais/ rendimentos';
        importMarketButton.addEventListener('click', async event => {
          event.preventDefault(); event.stopPropagation();
          if (busy) return;
          busy = true; controls();
          try {
            const summary = await importMarketData({ assetIds: group.assets.map(asset => asset.id), assetType: group.assetType, subType: group.subType,
              onData: result => { data = result; },
              onProgress: text => { importMarketButton.textContent = text; message(text); }
            });
            assetGroupToReopen = { owner: group.owner, assetType: group.assetType, subType: group.subType }; render();
            const incomplete = summary.some(step => step.failed || step.error);
            message(incomplete ? 'Importação concluída com pendências. Consulte o resumo.' : 'Importação concluída.', incomplete);
            const diagnostics = summary.flatMap(step => step.failures.map(failure => `${step.label} · ${failure.symbol}: ${failure.reason}`));
            if (diagnostics.length) message(`Importação concluída com pendências. ${diagnostics.join(' | ')}`, true);
            alert(`Resumo da importação — ${group.owner} · ${subtypes[group.subType]}\n\n${summary.map(step => `${step.label}: ${step.imported} registro(s) importado(s)${step.failed ? `; ${step.failed} não confirmado(s)` : ''}${step.error ? `\n${step.error}` : ''}${step.failures?.length ? `\n${[...new Set(step.failures.map(failure => failure.reason))].join(' ')}` : ''}`).join('\n')}`);
          } catch (error) { message(error.message || 'Não foi possível concluir a importação.', true); }
          finally { busy = false; importMarketButton.textContent = 'Importar mínimos/atuais/ rendimentos'; controls(); }
        });
        const quantityFileInput = document.createElement('input'); quantityFileInput.type = 'file'; quantityFileInput.accept = '.pdf,application/pdf'; quantityFileInput.hidden = true;
        quantityFileInput.addEventListener('change', async () => {
          const file = quantityFileInput.files?.[0];
          if (!file || busy || !['Ale', 'Ana'].includes(group.owner)) return;
          busy = true; controls(); importButton.textContent = 'Lendo PDF…';
          try {
            const recognized = await readRicoQuantitiesPdf(file);
            const updates = quantityUpdatesForAssets(group.assets, recognized);
            if (!updates.length) throw new Error('Nenhuma quantidade do PDF corresponde às siglas deste agrupamento.');
            importButton.textContent = 'Aguardando confirmação…';
            if (!await confirmQuantityImport({ owner: group.owner, subtype: subtypes[group.subType], assets: group.assets, updates, filename: file.name })) {
              message('Importação de quantidades cancelada.'); return;
            }
            importButton.textContent = 'Salvando…';
            const { response, result } = await fetchJsonWithTimeout('/api/admin/finance', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ type: 'asset-quantity-batch', owner: group.owner, subType: group.subType, items: updates }) });
            if (!response.ok) throw new Error(result.error || 'Não foi possível salvar as quantidades.');
            assetGroupToReopen = { owner: group.owner, assetType: group.assetType, subType: group.subType };
            const summary = pdfImportSummary('Quantidades', group, updates, result.assets, 'quantity');
            data = result; render(); message('Importação concluída. Consulte o resumo.'); alert(summary);
          } catch (error) { message(error.message || 'Não foi possível importar as quantidades.', true); }
          finally { quantityFileInput.value = ''; busy = false; importButton.textContent = 'Importar'; controls(); }
        });
        importButton.addEventListener('click', event => {
          event.preventDefault(); event.stopPropagation();
          if (busy) return;
          if (importChoice.value === 'quantity' && ['Ale', 'Ana'].includes(group.owner)) quantityFileInput.click();
          else if (importChoice.value === 'average') fileInput.click();
        });
        importControls.append(importChoice, importButton, importMarketButton, fileInput, quantityFileInput);
      }
      const wrap = document.createElement('div'); wrap.className = 'finance-table-wrap';
      const table = document.createElement('table');
      const caption = document.createElement('caption'); caption.className = 'sr-only'; caption.textContent = `Ativos de ${group.owner}, ${types[group.assetType]}, ${subtypes[group.subType]}`;
      const variable = group.assetType === 1;
      if (variable) table.classList.add('finance-variable-table');
      const fixed = group.assetType === 2;
      const headers = variable
        ? ['Sigla', 'Qtde.', 'Valor Mín.', 'Valor Atual', 'Preço Médio', 'Rend. Atual', 'DY médio (%)', 'Valor total (méd.)', 'DY atual (%)', 'Valor total (atual)', 'Ações']
        : fixed
          ? ['Nome', 'Valor de compra', 'Valor atual', 'Data de entrada', 'Data de retirada', 'Valorização', 'Ações']
          : ['Sigla', 'Nome', 'Quantidade', 'Preço médio', 'Valor total', 'Ações'];
      const head = document.createElement('thead'); const headerRow = document.createElement('tr');
      for (const label of headers) { const th = document.createElement('th'); th.textContent = label; headerRow.append(th); }
      head.append(headerRow);
      const body = document.createElement('tbody');
      const sortableRows = [];
      for (const asset of displayAssets) {
        const values = variable
          ? [asset.symbol || '—', quantity(asset.quantity), asset.minimumPrice == null ? '—' : money(asset.minimumPrice), hasCurrentPrice(asset) ? money(asset.currentPrice) : '—', money(asset.averagePrice), hasIncome(asset) ? incomeMoney(asset.currentIncome) : '—', hasIncome(asset) ? yieldPercent(asset.averageDy) : '—', money(Math.round(Number(asset.quantity) * Number(asset.averagePrice) * 100) / 100), hasIncome(asset) ? yieldPercent(asset.currentDy) : '—', money(currentAssetTotal(asset))]
          : fixed
            ? [asset.name, money(asset.total), asset.priceIsDefault ? '-' : money(currentAssetTotal(asset)), formatTransactionDate(asset.entryDate), formatTransactionDate(asset.exitDate), fixedAppreciation(asset)]
            : [asset.symbol || '—', asset.name, quantity(asset.quantity), money(asset.averagePrice), money(asset.total)];
        row(body, values, 'asset', asset);
        if (fixed && asset.name.length > 25) {
          const name = body.lastElementChild.cells[0];
          name.textContent = asset.name.slice(0,24) + '…';
          name.title = asset.name;
        }
        sortableRows.push({ asset, element: body.lastElementChild });
        if (variable && hasCurrentPrice(asset)) {
          const cell = body.lastElementChild.cells[3];
          const difference = priceDifferencePercent(asset);
          const hint = difference === null ? 'Comparação indisponível: preço médio não informado ou igual a zero.'
            : difference === 0 ? 'Preço atual igual ao preço médio (0,00%).'
            : `${new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(difference))}% ${difference > 0 ? 'acima' : 'abaixo'} do preço médio.`;
          cell.setAttribute('aria-label', `${cell.textContent}. ${hint}`);
          if (difference !== null) {
            const percentage = document.createElement('small'); percentage.className = 'finance-price-difference';
            const formatted = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(difference);
            percentage.textContent = `(${formatted}%)`;
            cell.append(document.createTextNode(' '), percentage);
          }
          if (difference !== null && difference !== 0) cell.classList.add(difference > 0 ? 'finance-price-above' : 'finance-price-below');
        }

        if ((asset.members || [asset]).some(member => undefinedAveragePriceAssetIds.has(member.id))) {
          const averageCell = body.lastElementChild?.cells[variable ? 4 : fixed ? 1 : 3];
          if (averageCell) { averageCell.classList.add('finance-value-undefined'); averageCell.title = 'Preço médio indefinido no PDF importado'; }
        }
      }
      if (variable && [1, 2].includes(group.subType)) {
        const sortKey = `${group.owner}:${group.subType}`;
        const sortValues = asset => [asset.symbol || null, asset.quantity, asset.minimumPrice, hasCurrentPrice(asset) ? asset.currentPrice : null, asset.averagePrice,
          hasIncome(asset) ? asset.currentIncome : null, hasIncome(asset) ? asset.averageDy : null,
          Math.round(Number(asset.quantity) * Number(asset.averagePrice) * 100) / 100,
          hasIncome(asset) ? asset.currentDy : null, currentAssetTotal(asset)];
        const sortButtons = [];
        const applySort = () => {
          const order = assetSortOrders.get(sortKey);
          if (!order) return;
          const missing = value => value == null || (typeof value === 'number' && !Number.isFinite(value));
          sortableRows.sort((a, b) => {
            const left = sortValues(a.asset)[order.index], right = sortValues(b.asset)[order.index];
            // Valores ausentes ficam no fim em ambas as direções.
            if (missing(left) || missing(right)) return Number(missing(left)) - Number(missing(right));
            const comparison = order.index === 0 ? left.localeCompare(right, 'pt-BR', { numeric: true }) : left - right;
            return comparison * (order.ascending ? 1 : -1);
          });
          for (const item of sortableRows) body.append(item.element);
          sortButtons.forEach((button, index) => {
            const active = order.index === index;
            headerRow.cells[index].setAttribute('aria-sort', active ? (order.ascending ? 'ascending' : 'descending') : 'none');
            button.textContent = `${headers[index]} ${active ? (order.ascending ? '↑' : '↓') : '↕'}`;
            button.setAttribute('aria-label', `${headers[index]}: ordenar em ordem ${active && order.ascending ? 'decrescente' : 'crescente'}`);
          });
        };
        headers.slice(0, -1).forEach((label, index) => {
          const button = document.createElement('button'); button.type = 'button'; button.className = 'finance-column-sort';
          button.textContent = `${label} ↕`; button.setAttribute('aria-label', `${label}: ordenar em ordem crescente`);
          headerRow.cells[index].setAttribute('aria-sort', 'none');
          button.addEventListener('click', () => {
            const previous = assetSortOrders.get(sortKey);
            assetSortOrders.set(sortKey, { index, ascending: previous?.index === index ? !previous.ascending : true });
            applySort();
          });
          headerRow.cells[index].replaceChildren(button); sortButtons.push(button);
        });
        applySort();
      }
      table.append(caption, head, body); wrap.append(table); details.append(summary);
      if (variable) {
        const options = document.createElement('div'); options.className = 'finance-column-options';
        const label = document.createElement('span'); label.textContent = 'Exibir também:'; options.append(label);
        const storageKey = `finance-optional-columns:${group.owner}:${group.subType}`;
        let preferences = {};
        try { preferences = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { /* Preferências locais são opcionais. */ }
        for (const [key, title, index] of [['currentDy', 'DY atual (%)', 8], ['currentTotal', 'Valor total (atual)', 9]]) {
          const option = document.createElement('label');
          const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = preferences[key] === true;
          const updateVisibility = () => {
            headerRow.cells[index].hidden = !checkbox.checked;
            for (const assetRow of body.rows) if (assetRow.cells.length === headers.length) assetRow.cells[index].hidden = !checkbox.checked;
          };
          checkbox.addEventListener('change', () => {
            preferences[key] = checkbox.checked;
            try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch { /* Mantém a escolha nesta exibição. */ }
            updateVisibility();
          });
          option.append(checkbox, document.createTextNode(title)); options.append(option); updateVisibility();
        }
        const filterLabel = document.createElement('label'); filterLabel.className = 'finance-price-filter';
        filterLabel.append(document.createTextNode('Exibir apenas:'));
        const priceFilter = document.createElement('select');
        priceFilter.setAttribute('aria-label', 'Filtrar preço atual em relação ao preço médio');
        priceFilter.title = 'Compara o preço atual com o preço médio.';
        for (const [value, text] of [['', 'Todos'], ['above', 'Acima do preço atual'], ['below', 'Abaixo do preço atual']]) {
          const option = document.createElement('option'); option.value = value; option.textContent = text;
          if (value) option.title = `Preço atual ${value === 'above' ? 'acima' : 'abaixo'} do preço médio`;
          priceFilter.append(option);
        }
        const filterKey = `${group.owner}:${group.subType}`;
        priceFilter.value = assetPriceFilters.get(filterKey) || '';
        const emptyFilter = document.createElement('p'); emptyFilter.className = 'draft-note finance-price-filter-empty';
        emptyFilter.textContent = 'Nenhum ativo corresponde ao filtro de preços.'; emptyFilter.setAttribute('role', 'status');
        const applyPriceFilter = () => {
          let visible = 0;
          for (const item of sortableRows) {
            item.element.hidden = !matchesPriceFilter(item.asset, priceFilter.value);
            if (!item.element.hidden) visible++;
          }
          emptyFilter.hidden = visible > 0;
        };
        priceFilter.addEventListener('change', () => { assetPriceFilters.set(filterKey, priceFilter.value); applyPriceFilter(); });
        filterLabel.append(priceFilter); options.append(filterLabel); wrap.append(emptyFilter); applyPriceFilter();
        if (importControls) options.append(importControls);
        if ([1, 2].includes(group.subType)) {
          const simulation = document.createElement('div'); simulation.className = 'finance-import-controls';
          const selectLabel = document.createElement('label');
          const selectAll = document.createElement('input'); selectAll.type = 'checkbox';
          selectLabel.append(selectAll, ' Selecionar todos os ativos visíveis');
          const simulate = document.createElement('button'); simulate.type = 'button'; simulate.className = 'button button-secondary'; simulate.textContent = 'Simular Vendas';
          const count = document.createElement('span'); count.setAttribute('aria-live', 'polite');
          const choices = sortableRows.map(item => {
            const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
            checkbox.setAttribute('aria-label', `Selecionar ${item.asset.symbol} para simular venda`);
            checkbox.style.marginRight = '0.5rem'; checkbox.style.width = 'auto';
            item.element.cells[0].prepend(checkbox);
            return { ...item, checkbox };
          });
          const updateSelection = () => {
            const visible = choices.filter(item => !item.element.hidden);
            const selected = visible.filter(item => item.checkbox.checked).length;
            simulate.disabled = selected === 0; count.textContent = `${selected} selecionado(s)`;
            selectAll.checked = visible.length > 0 && selected === visible.length;
            selectAll.indeterminate = selected > 0 && selected < visible.length;
          };
          choices.forEach(item => item.checkbox.addEventListener('change', updateSelection));
          selectAll.addEventListener('change', () => { choices.filter(item => !item.element.hidden).forEach(item => { item.checkbox.checked = selectAll.checked; }); updateSelection(); });
          priceFilter.addEventListener('change', () => { choices.filter(item => item.element.hidden).forEach(item => { item.checkbox.checked = false; }); updateSelection(); });
          simulate.addEventListener('click', () => showSaleSimulation(choices.filter(item => !item.element.hidden && item.checkbox.checked).map(item => item.asset), request));
          simulation.append(selectLabel, simulate, count); options.append(simulation); updateSelection();
        }
        details.append(options);
      }
      details.append(wrap); ownerGroups.get(group.owner).append(details);
    }
    assetGroupToReopen = null;
  }
  function renderAssetManagement(assets) {
    const container = $('#finance-assets-groups'); container.replaceChildren(); $('#finance-assets-empty').hidden = Boolean(assets.length);
    const groups = new Map();
    for (const asset of assets) {
      const key = `${asset.owner}\u0000${asset.assetType}\u0000${asset.subType}`;
      if (!groups.has(key)) groups.set(key, { owner: asset.owner, assetType: asset.assetType, subType: asset.subType, assets: [] });
      groups.get(key).assets.push(asset);
    }
    for (const group of groups.values()) {
      const details = document.createElement('details'); details.className = 'finance-asset-group'; details.open = true;
      const summary = document.createElement('summary'); summary.textContent = `${group.owner} · ${types[group.assetType]} · ${subtypes[group.subType]} (${group.assets.length})`;
      const wrap = document.createElement('div'); wrap.className = 'finance-table-wrap'; const table = document.createElement('table');
      const head = document.createElement('thead'); const header = document.createElement('tr');
      const managementHeaders = group.assetType === 2
        ? ['Selecionar', 'Sigla', 'Nome', 'Quantidade', 'Valor de compra', 'Data de entrada', 'Data de retirada', 'Valor total']
        : ['Selecionar', 'Sigla', 'Nome', 'Quantidade', 'Preço médio', 'Valor total'];
      for (const label of managementHeaders) { const th = document.createElement('th'); th.textContent = label; header.append(th); }
      head.append(header); const body = document.createElement('tbody');
      for (const asset of group.assets) {
        const tr = document.createElement('tr'); const selectCell = document.createElement('td'); const checkbox = document.createElement('input');
        checkbox.type = 'checkbox'; checkbox.className = 'finance-asset-select'; checkbox.dataset.id = asset.id; checkbox.dataset.revision = asset.revision;
        checkbox.dataset.locked = String(asset.transactionCount > 0); checkbox.disabled = busy || asset.transactionCount > 0;
        checkbox.setAttribute('aria-label', asset.transactionCount ? `${asset.symbol}: possui transações e não pode ser excluído` : `Selecionar ${asset.symbol} para exclusão`);
        if (asset.transactionCount) checkbox.title = 'Exclua primeiro as transações vinculadas.';
        selectCell.append(checkbox); tr.append(selectCell);
        const managementValues = group.assetType === 2
          ? [asset.symbol || '—', asset.name, quantity(asset.quantity), money(asset.averagePrice), formatTransactionDate(asset.entryDate), formatTransactionDate(asset.exitDate), money(asset.total)]
          : [asset.symbol || '—', asset.name, quantity(asset.quantity), money(asset.averagePrice), money(asset.total)];
        for (const value of managementValues) { const td = document.createElement('td'); td.textContent = value; tr.append(td); }
        body.append(tr);
      }
      table.append(head, body); wrap.append(table); details.append(summary, wrap); container.append(details);
    }
    updateAssetSelectAllState();
  }
  function updateAssetSelectAllState() {
    const master = $('#finance-assets-select-all');
    const eligible = [...document.querySelectorAll('.finance-asset-select[data-locked="false"]')];
    const selected = eligible.filter(input => input.checked).length;
    master.checked = Boolean(eligible.length) && selected === eligible.length;
    master.indeterminate = selected > 0 && selected < eligible.length;
    master.dataset.locked = String(!eligible.length);
    master.disabled = busy || !eligible.length;
  }
  function inlineField(label, name, value, options = {}) {
    const wrapper = document.createElement('label'); wrapper.textContent = label;
    let input;
    if (options.choices) {
      input = document.createElement('select');
      for (const [choiceValue, choiceLabel] of options.choices) input.add(new Option(choiceLabel, choiceValue));
    } else {
      input = document.createElement('input'); input.type = options.type || 'text';
      for (const [key, item] of Object.entries(options.attributes || {})) input.setAttribute(key, item);
    }
    input.name = name;
    if (input.type === 'checkbox') input.checked = Boolean(value);
    else input.value = value ?? '';
    wrapper.append(input); return wrapper;
  }
  function startInlineAssetEdit(record, sourceRow) {
    const td = document.createElement('td'); td.colSpan = sourceRow.children.length; const form = document.createElement('form'); form.className = 'finance-inline-edit';
    const typeChoices = Object.entries(types); const ownerChoices = [['Ale', 'Ale'], ['Ana', 'Ana']];
    const owner = inlineField('Proprietário', 'owner', record.owner, { choices: ownerChoices });
    const type = inlineField('Tipo', 'assetType', record.assetType, { choices: typeChoices });
    const subtype = inlineField('Subtipo', 'subType', record.subType, { choices: (SUBTYPES_BY_TYPE[record.assetType] || []).map(value => [value, subtypes[value]]) });
    const name = inlineField('Nome', 'name', record.name, { attributes: { maxlength: '30', required: '' } });
    const symbol = inlineField('Sigla', 'symbol', record.symbol, { attributes: { maxlength: '7', required: '' } });
    const amount = inlineField('Quantidade', 'quantity', record.quantity, { type: 'number', attributes: { min: '0', step: '1', required: '' } });
    const average = inlineField('Preço médio / Valor de compra', 'averagePrice', record.averagePrice, { type: 'number', attributes: { min: '0', step: '0.01', required: '' } });
    const current = inlineField('Valor atual', 'currentPrice', record.priceIsDefault ? '' : record.currentPrice, { type: 'number', attributes: { min: '0', step: '0.01' } });
    const income = inlineField('Rendimento atual', 'currentIncome', record.currentIncome, { type: 'number', attributes: { min: '0', step: '0.00001' } });
    const entryDate = inlineField('Data de entrada', 'entryDate', record.entryDate, { type: 'date' });
    const exitDate = inlineField('Data de retirada', 'exitDate', record.exitDate, { type: 'date' });
    const availableForPropertyEntry = inlineField('Disponível para entrada em imóvel', 'availableForPropertyEntry', record.availableForPropertyEntry, { type: 'checkbox' });
    const fetchIncome = document.createElement('button'); fetchIncome.type = 'button'; fetchIncome.className = 'button button-secondary finance-income-fetch'; fetchIncome.textContent = 'Obter rendimento';
    const incomeResult = document.createElement('small'); incomeResult.className = 'finance-income-result'; incomeResult.setAttribute('role', 'status'); incomeResult.setAttribute('aria-live', 'polite');
    income.append(fetchIncome, incomeResult);
    const fields = document.createElement('div'); fields.className = 'finance-inline-fields'; fields.append(owner, type, subtype, name, symbol, amount, average, current, income, entryDate, exitDate, availableForPropertyEntry);
    const actions = document.createElement('div'); actions.className = 'finance-row-actions';
    const save = document.createElement('button'); save.type = 'submit'; save.className = 'button button-primary'; save.textContent = 'Salvar';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'button button-secondary'; cancel.textContent = 'Cancelar';
    actions.append(save, cancel); form.append(fields, actions); td.append(form); sourceRow.replaceChildren(td);
    const updateInlineFields = () => {
      const selectedType = Number(form.elements.assetType.value); const choices = SUBTYPES_BY_TYPE[selectedType] || [];
      const previous = Number(form.elements.subType.value); form.elements.subType.replaceChildren(...choices.map(value => new Option(subtypes[value], value)));
      form.elements.subType.value = choices.includes(previous) ? previous : choices[0];
      const classification = { assetType: selectedType, subType: Number(form.elements.subType.value) };
      current.hidden = !hasCurrentPrice(classification); income.hidden = !hasIncome(classification);
      entryDate.hidden = selectedType !== 2; exitDate.hidden = selectedType !== 2;
      fetchIncome.hidden = !(selectedType === 1 && [1, 2].includes(classification.subType));
    };
    type.querySelector('select').addEventListener('change', updateInlineFields); subtype.querySelector('select').addEventListener('change', updateInlineFields); updateInlineFields();
    if (record.transactionCount) { form.elements.quantity.readOnly = true; form.elements.averagePrice.readOnly = true; }
    fetchIncome.addEventListener('click', async () => {
      const ticker = form.elements.symbol.value.trim().toUpperCase();
      if (!ticker) { incomeResult.textContent = 'Informe a sigla do ativo.'; return; }
      const category = Number(form.elements.subType.value) === 1 ? 'stock' : 'fii';
      fetchIncome.disabled = true; incomeResult.textContent = 'Consultando Status Invest…';
      try {
        const { response, result } = await fetchJsonWithTimeout(`/api/admin/finance/income?symbol=${encodeURIComponent(ticker)}&category=${category}`, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) throw new Error(result.error || 'Consulta indisponível.');
        form.elements.currentIncome.value = Number(result.value).toFixed(5);
        incomeResult.textContent = `${result.source}: ${money(result.value)} por cota. Clique em Salvar para confirmar.`;
      } catch (error) { incomeResult.textContent = error.message || 'Não foi possível obter o rendimento.'; }
      finally { fetchIncome.disabled = false; }
    });
    cancel.addEventListener('click', () => {
      assetGroupToReopen = { owner: record.owner, assetType: record.assetType, subType: record.subType };
      render();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault(); const f = form.elements;
      assetGroupToReopen = { owner: f.owner.value, assetType: Number(f.assetType.value), subType: Number(f.subType.value) };
      const ok = await request({ type: 'asset', operation: 'update', id: record.id, revision: record.revision, owner: f.owner.value, assetType: Number(f.assetType.value), subType: Number(f.subType.value), name: f.name.value, symbol: f.symbol.value, quantity: Number(f.quantity.value), averagePrice: Number(f.averagePrice.value), currentPrice: f.currentPrice.value === '' ? null : Number(f.currentPrice.value), currentIncome: f.currentIncome.value === '' ? null : Number(f.currentIncome.value), entryDate: f.entryDate.value || null, exitDate: f.exitDate.value || null, availableForPropertyEntry: f.availableForPropertyEntry.checked });
      if (ok) message('Ativo atualizado com sucesso.');
      else assetGroupToReopen = null;
    });
    form.elements.name.focus();
  }
  function updateSubtypes(selection = assetForm.elements.subType.value) {
    const type = Number(assetForm.elements.assetType.value);
    const choices = SUBTYPES_BY_TYPE[type] || [];
    assetForm.elements.subType.replaceChildren(...choices.map(value => new Option(subtypes[value], value)));
    if (choices.includes(Number(selection))) assetForm.elements.subType.value = selection;
    $('#finance-subtype-field').hidden = type === 3;
    assetForm.elements.subType.disabled = busy || !data || type === 3;
    marketFields();
  }
  function marketFields() {
    const type = assetForm.elements.assetType.value;
    const classification = { assetType: Number(type), subType: Number(assetForm.elements.subType.value) };
    const visible = hasIncome(classification);
    const currentVisible = hasCurrentPrice(classification);
    const fixedIncome = type === '2';
    $('#finance-average-price-label').textContent = fixedIncome ? 'Valor de Compra (R$)' : 'Preço médio (R$)';
    $('#finance-current-price-hint').textContent = fixedIncome ? 'Opcional. Em branco, acompanha o valor de compra.' : 'Opcional. Em branco, acompanha o preço médio.';
    $('#finance-asset-total-hint').textContent = fixedIncome ? 'Calculado automaticamente: quantidade × valor de compra.' : 'Calculado automaticamente: quantidade × preço médio.';
    assetForm.querySelector('[data-current-price-field]').hidden = !currentVisible;
    assetForm.elements.currentPrice.disabled = !currentVisible || busy || !data;
    assetForm.querySelectorAll('[data-market-field]').forEach(label => {
      label.hidden = !visible;
      label.querySelector('input').disabled = !visible || busy || !data;
    });
    assetForm.querySelectorAll('[data-fixed-date-field]').forEach(label => {
      label.hidden = !fixedIncome;
      label.querySelector('input').disabled = !fixedIncome || busy || !data;
    });
    assetForm.elements.currentPrice.placeholder = assetForm.elements.averagePrice.value
      ? money(Number(assetForm.elements.averagePrice.value)) : fixedIncome ? 'Usar valor de compra' : 'Usar preço médio';
    const fields = assetForm.elements;
    const average = fields.quantity.value !== '' && Number(fields.quantity.value) === 0
      ? 0 : fields.averagePrice.value === '' ? NaN : Number(fields.averagePrice.value);
    const current = fields.currentPrice.value === '' ? average : Number(fields.currentPrice.value);
    const income = fields.currentIncome.value === '' ? 0 : Number(fields.currentIncome.value);
    const yields = calculateYields(income, current, average);
    fields.currentDy.value = yieldPercent(yields.currentDy);
    fields.averageDy.value = yieldPercent(yields.averageDy);
  }
  const allocationPercent = new Intl.NumberFormat('pt-BR', { minimumFractionDigits:2, maximumFractionDigits:2 });
  const share = value => value > 0 && value < 0.005 ? '<0,01%' : allocationPercent.format(value) + '%';

  function renderAllocationDetail(group, color, valueLabel) {
    const detail = $('#finance-allocation-detail');
    detail.replaceChildren();
    detail.hidden = !group?.amount;
    if (detail.hidden) return;
    detail.style.setProperty('--group-color',color);
    const title = document.createElement('h4');
    title.textContent = 'Composição de ' + types[group.type];
    const table = document.createElement('table');
    const header = table.createTHead().insertRow();
    for (const label of ['Ativo',valueLabel,'% do grupo','% da carteira']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      header.append(th);
    }
    const body = table.createTBody();
    for (const item of group.holdings) {
      const line = body.insertRow();
      const name = line.insertCell();
      name.textContent = item.label;
      if (group.type !== 3) {
        const subtype = document.createElement('small');
        subtype.textContent = subtypes[item.subType];
        name.append(subtype);
      }
      line.insertCell().textContent = money(item.amount);
      const weight = line.insertCell();
      weight.textContent = share(item.groupPercent);
      const bar = document.createElement('span');
      bar.style.width = item.groupPercent + '%';
      weight.append(bar);
      line.insertCell().textContent = share(item.percent);
    }
    detail.append(title,table);
  }

  function renderAllocation() {
    const basis = $('#finance-allocation-basis');
    const assets = (data?.assets || []).filter(asset => !selectedOwner || asset.owner === selectedOwner);
    const allocation = assetAllocation(assets, basis.value);
    const colors = ['#c89b5b', '#71b6aa', '#879dd8'];
    const hasValue = allocation.some(item => item.amount > 0);
    $('#finance-pie-content').hidden = !hasValue;
    $('#finance-pie-empty').hidden = hasValue;
    const legend = $('#finance-pie-legend');
    legend.replaceChildren();
    const selected = allocation.find(item=>item.type === selectedAssetType);
    renderAllocationDetail(selected, colors[selectedAssetType-1], basis.selectedOptions[0].textContent);
    const segments = [];
    let start = 0;
    const descriptions = [];
    allocation.forEach((item, index) => {
      const percent = share(item.percent);
      const description = `${types[item.type]}: ${money(item.amount)} (${percent})`;
      descriptions.push(description);
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'finance-legend-filter';
      button.dataset.filterType = item.type;
      button.setAttribute('aria-pressed', String(selectedAssetType === item.type));
      button.setAttribute('aria-controls', 'finance-asset-groups finance-history finance-allocation-detail');
      button.setAttribute('aria-label', `${selectedAssetType === item.type ? 'Remover filtro' : 'Filtrar listas por'} ${types[item.type]}. ${money(item.amount)}, ${percent}`);
      button.disabled = busy || !data;
      const swatch = document.createElement('span');
      swatch.className = 'finance-pie-swatch'; swatch.style.backgroundColor = colors[index]; swatch.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span'); label.textContent = types[item.type];
      const amount = document.createElement('strong'); amount.textContent = `${money(item.amount)} · ${percent}`;
      const categories = new Map();
      for (const holding of item.holdings) {
        categories.set(holding.subType,(categories.get(holding.subType) || 0) + holding.groupPercent);
      }
      if (categories.size > 1) {
        const summary = document.createElement('small');
        summary.textContent = [...categories].sort((a,b)=>b[1]-a[1])
          .map(([key,value])=>subtypes[key] + ' ' + share(value)).join(' · ') + ' do grupo';
        label.append(summary);
      }
      button.append(swatch, label, amount); li.append(button); legend.append(li);
      if (item.percent > 0) {
        segments.push(`${colors[index]} ${start}% ${start + item.percent}%`);
        start += item.percent;
      }
    });
    $('#finance-pie').style.background = hasValue ? `conic-gradient(${segments.join(',')})` : '';
    $('#finance-pie').setAttribute('aria-label', hasValue ? descriptions.join('; ') : 'Sem valores para exibir');
  }
  const signedMoney = new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL', signDisplay:'exceptZero' });
  const signedRate = new Intl.NumberFormat('pt-BR', { style:'percent', minimumFractionDigits:2, signDisplay:'exceptZero' });

  function showDifference(element, current, average) {
    const { amount, rate } = assetValueDifference(current, average);
    element.textContent = signedMoney.format(amount) + ' (' + (rate == null ? '—' : signedRate.format(rate)) + ')';
    element.className = amount > 0 ? 'finance-gain' : amount < 0 ? 'finance-loss' : '';
  }

  function renderAssetTotal(totals) {
    $('#finance-total').textContent = money(totals.currentValue);
    showDifference($('#finance-total-change'), totals.currentValue, totals.averageValue);
    const breakdown = $('#finance-total-breakdown');
    breakdown.replaceChildren();
    for (const [key, label] of [['stocks','Ações'], ['fiis','FIIs'], ['fixed','Renda Fixa'], ['others','Outros']]) {
      const current = totals.currentByCategory[key];
      const average = totals.averageByCategory[key];
      if (key === 'others' && !current && !average) continue;
      const line = document.createElement('div');
      const name = document.createElement('span');
      const value = document.createElement('span');
      const difference = document.createElement('span');
      name.textContent = label;
      value.textContent = money(current);
      showDifference(difference, current, average);
      line.append(name, value, difference);
      breakdown.append(line);
    }
  }

  function render() {
    renderMonitors();
    renderAllocation();
    const ownerAssets = data.assets.filter(asset => !selectedOwner || asset.owner === selectedOwner);
    renderRadar(radar, ownerAssets);
    const ownerTransactions = data.transactions.filter(item => !selectedOwner || item.owner === selectedOwner);
    const overviewTotals = financeOverviewTotals(ownerAssets);
    renderAssetTotal(overviewTotals);
    $('#finance-average-total').textContent = money(overviewTotals.averageValue);
    $('#finance-average-breakdown').textContent = `(Ações: ${money(overviewTotals.averageByCategory.stocks)} - FIIs: ${money(overviewTotals.averageByCategory.fiis)} - Renda Fixa: ${money(overviewTotals.averageByCategory.fixed)} - Outros: ${money(overviewTotals.averageByCategory.others)})`;
    $('#finance-property-entry-current').textContent = money(overviewTotals.availableCurrentValue);
    $('#finance-property-entry-average').textContent = money(overviewTotals.availableAverageValue);
    showDifference($('#finance-property-entry-change'), overviewTotals.availableCurrentValue, overviewTotals.availableAverageValue);
    $('#finance-income-total').textContent = money(overviewTotals.monthlyIncome);
    $('#finance-income-breakdown').textContent = `(Ações: ${money(overviewTotals.stockMonthlyIncome)} - FIIs: ${money(overviewTotals.fiiMonthlyIncome)})`;
    const monthlyYields = financeMonthlyYields(overviewTotals);
    $('#finance-variable-current-dy').textContent = yieldPercent(monthlyYields.currentFii);
    $('#finance-variable-current-dy-combined').textContent = `DY FIIs + Ações (Total) - Mensal: ${yieldPercent(monthlyYields.currentCombined)}`;
    $('#finance-variable-average-dy').textContent = yieldPercent(monthlyYields.averageFii);
    $('#finance-variable-average-dy-combined').textContent = `DY FIIs + Ações (Médio) - Mensal: ${yieldPercent(monthlyYields.averageCombined)}`;
    $('#finance-count').textContent = ownerAssets.length;
    $('#finance-count-breakdown').textContent = `(Ações: ${overviewTotals.countByCategory.stocks} - FIIs: ${overviewTotals.countByCategory.fiis} - Renda Fixa: ${overviewTotals.countByCategory.fixed})`;
    const assets = selectedAssetType === null ? ownerAssets : ownerAssets.filter(asset => asset.assetType === selectedAssetType);
    const transactions = selectedAssetType === null ? ownerTransactions : ownerTransactions.filter(item => item.assetType === selectedAssetType);
    const ownerLabel = selectedOwner || 'Todos os proprietários';
    $('#finance-filter-status').textContent = selectedAssetType === null
      ? `Proprietário: ${ownerLabel}. Exibindo todos os tipos de ativos.`
      : `Proprietário: ${ownerLabel}. Filtro: ${types[selectedAssetType]} — ${assets.length} ativo(s) e ${transactions.length} transação(ões).`;
    $('#finance-filter-clear').hidden = selectedAssetType === null;
    $('#finance-empty').textContent = selectedAssetType === null ? 'Nenhum ativo cadastrado. Comece em “Incluir ativo”.' : `Nenhum ativo do tipo ${types[selectedAssetType]}.`;
    $('#finance-history-empty').textContent = selectedAssetType === null ? 'Nenhuma transação registrada.' : `Nenhuma transação do tipo ${types[selectedAssetType]}.`;
    $('#finance-empty').hidden = assets.length > 0;
    $('#finance-history-empty').hidden = transactions.length > 0;
    $('#finance-asset-groups').replaceChildren();
    $('#finance-history').replaceChildren();
    renderAssetGroups(assets);
    renderAssetManagement(data.assets);
    updateTransactionAssets();
    [...transactions].reverse().forEach(item => row($('#finance-history'), [item.owner, formatTransactionDate(item.transactionDate), new Date(item.createdAt).toLocaleString('pt-BR'), item.name, item.operation || 'COMPRA', item.saleSymbol || '—', types[item.assetType], subtypes[item.subType], quantity(item.quantity), item.saleAveragePrice == null ? '—' : money(item.saleAveragePrice), item.saleCurrentPrice == null ? '—' : money(item.saleCurrentPrice), item.saleCost == null ? '—' : money(item.saleCost), money(item.value)], 'transaction', item));
  }
  function resetMonitor() { monitorId = crypto.randomUUID(); monitorForm.reset(); }
  $('#finance-monitor-new').addEventListener('click', resetMonitor);
  monitorForm.addEventListener('submit', async event => {
    event.preventDefault();
    const fields = monitorForm.elements;
    try {
      const action = validateMonitor({ id: monitorId, symbol: fields.symbol.value, subType: Number(fields.subType.value), points: [0,1,2].map(index => ({ date: fields[`date${index}`].value, value: fields[`value${index}`].value === '' ? null : Number(fields[`value${index}`].value) })) });
      if (await request({ ...action, type: 'monitor' })) resetMonitor();
    } catch (error) { message(error.message, true); }
  });
  function renderMonitors() {
    const body = $('#finance-monitor-rows'); body.replaceChildren();
    $('#finance-monitor-empty').hidden = Boolean(data?.monitors?.length);
    for (const item of data?.monitors || []) {
      const row = document.createElement('tr');
      for (const value of [item.symbol, item.subType === 1 ? 'Ação' : 'FIIs', ...item.points.flatMap(point => [point.date ? formatTransactionDate(point.date) : '—', point.value == null ? '—' : money(point.value)])]) {
        const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
      }
      for (const index of [1, 2]) {
        const change = monitorChangePercent(item.points[index - 1], item.points[index]);
        if (change === null) continue;
        const percentage = document.createElement('small'); percentage.className = 'finance-price-difference';
        percentage.textContent = ` (${change > 0 ? '+' : ''}${change.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%)`;
        percentage.title = `Variação em relação ao valor atual ${index}`;
        if (change !== 0) percentage.style.color = change > 0 ? '#69aaff' : '#ef7b72';
        row.cells[3 + index * 2].append(percentage);
      }
      const cell = document.createElement('td'); const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'button button-secondary'; edit.textContent = 'Editar';
      edit.addEventListener('click', () => {
        if (busy) return;
        monitorId = item.id; monitorForm.elements.symbol.value = item.symbol; monitorForm.elements.subType.value = item.subType;
        item.points.forEach((point,index) => { monitorForm.elements[`date${index}`].value = point.date || ''; monitorForm.elements[`value${index}`].value = point.value ?? ''; });
        monitorForm.scrollIntoView({ behavior: 'smooth', block: 'start' }); monitorForm.elements.symbol.focus({ preventScroll: true });
      });
      cell.append(edit); row.append(cell); body.append(row);
    }
  }
  async function request(action) {
    if (busy) return false;
    const token = ++generation;
    busy = true; controls(); message(action ? 'Salvando…' : 'Carregando dados…');
    try {
      const response = await fetch('/api/admin/finance', {
        method: action ? 'POST' : 'GET', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        ...(action ? { body: JSON.stringify(action) } : {})
      });
      const result = await response.json();
      if (token !== generation) return false;
      if (!response.ok) throw new Error(result.error || 'Não foi possível acessar Investimentos.');
      data = result; render(); if (!action) loadRadar(); message(action ? 'Salvo com sucesso.' : 'Dados atualizados.');
      return true;
    } catch (error) {
      if (token === generation) message(error.message || 'Não foi possível acessar Investimentos.', true);
      return false;
    } finally { if (token === generation) { busy = false; controls(); } }
  }
  function area(finance) {
    section.hidden = !finance;
    $('#admin-form').hidden = finance;
    $('#show-content').setAttribute('aria-pressed', String(!finance));
    $('#show-finance').setAttribute('aria-pressed', String(finance));
    if (finance && !data) request();
  }
  function updateRecordFooter(kind, record) {
    const footer = $(`#finance-${kind}-updated`);
    footer.replaceChildren();
    if (!record) { footer.textContent = 'Ainda não salvo'; return; }
    if (!record.updatedAt || !Number.isFinite(Date.parse(record.updatedAt))) {
      footer.textContent = 'Não disponível para este registro antigo'; return;
    }
    const time = document.createElement('time'); time.dateTime = record.updatedAt;
    time.textContent = new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).format(new Date(record.updatedAt));
    footer.append(time);
  }
  function clearEdit(kind) {
    updateRecordFooter(kind, null);
    if (kind === 'asset') {
      editingAsset = null; assetForm.reset(); assetRequestId = crypto.randomUUID();
      assetForm.elements.quantity.readOnly = false; assetForm.elements.averagePrice.readOnly = false;
      $('#finance-asset-title').textContent = 'Incluir ativo';
      $('#finance-asset-edit-note').hidden = true; $('#finance-asset-cancel').hidden = true;
      assetForm.querySelector('[type="submit"]').textContent = 'Salvar ativo'; updateSubtypes();
    } else {
      editingTransaction = null; transactionForm.reset(); transactionForm.elements.transactionDate.value = todayInSaoPaulo(); transactionRequestId = crypto.randomUUID();
      $('#finance-transaction-title').textContent = 'Incluir transações'; $('#finance-transaction-cancel').hidden = true;
      transactionForm.querySelector('[type="submit"]').textContent = 'Salvar transação'; updateTransactionAssets();
    }
  }
  function editRecord(kind, record, sourceRow) {
    message('');
    if (kind === 'asset') { startInlineAssetEdit(record, sourceRow); return; }
    if (kind === 'asset') {
      clearEdit(kind); editingAsset = { ...record };
      const fields = assetForm.elements;
      fields.owner.value = record.owner; fields.name.value = record.name; fields.symbol.value = record.symbol || ''; fields.assetType.value = record.assetType; updateSubtypes(record.subType);
      fields.quantity.value = record.quantity; fields.averagePrice.value = record.averagePrice;
      fields.currentPrice.value = record.priceIsDefault ? '' : record.currentPrice;
      fields.currentIncome.value = record.currentIncome;
      fields.quantity.readOnly = record.transactionCount > 0; fields.averagePrice.readOnly = record.transactionCount > 0;
      $('#finance-asset-edit-note').hidden = !record.transactionCount;
      $('#finance-asset-title').textContent = 'Editar ativo'; $('#finance-asset-cancel').hidden = false;
      assetForm.querySelector('[type="submit"]').textContent = 'Salvar alterações';
      fields.total.value = money(record.total); marketFields(); view('asset'); fields.name.focus();
    } else {
      clearEdit(kind); editingTransaction = { ...record };
      const fields = transactionForm.elements;
      fields.owner.value = record.owner; fields.assetType.value = record.assetType; updateTransactionAssets(record.assetId); fields.quantity.value = record.quantity;
      fields.transactionDate.value = record.transactionDate || '';
      fields.unitPrice.value = (record.value / record.quantity).toFixed(2);
      $('#finance-transaction-title').textContent = 'Editar transação'; $('#finance-transaction-cancel').hidden = false;
      transactionForm.querySelector('[type="submit"]').textContent = 'Salvar alterações';
      total(transactionForm, 'unitPrice', 'value'); view('transaction'); fields.quantity.focus();
      if (Math.round(Number(fields.unitPrice.value) * 100) * record.quantity !== Math.round(record.value * 100)) {
        message('O valor unitário deste registro antigo foi arredondado para duas casas. Confira o novo total antes de salvar.');
      }
    }
    updateRecordFooter(kind, record);
  }
  section.addEventListener('click', async event => {
    const button = event.target.closest('[data-record-action]');
    if (!button || busy || !data) return;
    const { kind, id, recordAction } = button.dataset;
    const record = (kind === 'asset' ? data.assets : data.transactions).find(item => item.id === id);
    if (!record) return;
    if (recordAction === 'edit') { editRecord(kind, record, button.closest('tr')); return; }
    if (kind === 'asset' && record.transactionCount > 0) {
      message('Este ativo possui transações. Exclua primeiro as transações vinculadas no histórico.', true); return;
    }
    const detail = kind === 'asset' ? `Excluir o ativo “${record.name}”?` : `Excluir a transação de ${money(record.value)} de “${record.name}”? O saldo do ativo será recalculado.`;
    if (!window.confirm(`${detail} Esta ação não pode ser desfeita.`)) return;
    if (await request({ type: kind, operation: 'delete', id, revision: record.revision })) {
      clearEdit('asset'); clearEdit('transaction'); view('overview'); message('Registro excluído com sucesso.');
    }
  });
  $('#finance-asset-cancel').addEventListener('click', () => { clearEdit('asset'); view('overview'); message(''); });
  $('#finance-transaction-cancel').addEventListener('click', () => { clearEdit('transaction'); view('overview'); message(''); });
  $('#finance-allocation-basis').addEventListener('change', renderAllocation);
  $('#finance-pie-legend').addEventListener('click', event => {
    const button = event.target.closest('[data-filter-type]');
    if (!button || busy || !data) return;
    const type = Number(button.dataset.filterType);
    selectedAssetType = selectedAssetType === type ? null : type;
    render();
    // Renderizar a legenda recria os botões; preserva o foco para uso por teclado.
    $(`[data-filter-type="${type}"]`).focus();
  });
  $('#finance-filter-clear').addEventListener('click', () => {
    if (busy || !data) return;
    const previousType = selectedAssetType;
    selectedAssetType = null; render();
    if (previousType !== null) $(`[data-filter-type="${previousType}"]`)?.focus();
  });
  $('#finance-owner-filter').addEventListener('change', event => {
    if (busy || !data) return;
    selectedOwner = event.target.value; render();
  });
  $('#finance-print-pdf').addEventListener('click', () => {
    if (busy || !data) return;
    const previousType = selectedAssetType;
    const openGroups = [...$('#finance-asset-groups').querySelectorAll('details')].map(details => details.open);
    selectedAssetType = null;
    render();
    const printableGroups = [...$('#finance-asset-groups').querySelectorAll('details')];
    printableGroups.forEach(details => { details.open = true; });
    document.body.classList.add('finance-printing');
    let restored = false;
    const restore = () => {
      if (restored) return;
      restored = true; document.body.classList.remove('finance-printing'); selectedAssetType = previousType; render();
      [...$('#finance-asset-groups').querySelectorAll('details')].forEach((details, index) => { details.open = openGroups[index] ?? true; });
    };
    window.addEventListener('afterprint', restore, { once: true });
    requestAnimationFrame(() => requestAnimationFrame(() => { window.print(); setTimeout(restore, 1000); }));
  });
  $('#finance-assets-delete').addEventListener('click', async () => {
    if (busy || !data) return;
    const items = [...document.querySelectorAll('.finance-asset-select:checked')].map(input => ({ id: input.dataset.id, revision: Number(input.dataset.revision) }));
    if (!items.length) { message('Selecione ao menos um ativo para excluir.', true); return; }
    if (!confirm(`Excluir ${items.length} ativo(s) selecionado(s)? Esta ação não pode ser desfeita.`)) return;
    if (await request({ type: 'asset-delete-batch', items })) { view('assets'); message(`${items.length} ativo(s) excluído(s) com sucesso.`); }
  });
  $('#finance-assets-select-all').addEventListener('change', event => {
    document.querySelectorAll('.finance-asset-select[data-locked="false"]').forEach(input => { input.checked = event.target.checked; });
    updateAssetSelectAllState();
  });
  $('#finance-assets-groups').addEventListener('change', event => {
    if (event.target.matches('.finance-asset-select')) updateAssetSelectAllState();
  });
  $('#show-finance').addEventListener('click', () => area(true));
  $('#show-content').addEventListener('click', () => area(false));
  async function loadRadar(refresh = false) {
    const pending = { ...radar, pending:true };
    radar = pending;
    controls();
    $('#finance-radar-status').textContent = refresh ? 'Consultando o mercado…' : 'Carregando radar…';
    try {
      const { response, result } = await fetchJsonWithTimeout('/api/admin/finance/radar', {
        method:refresh ? 'POST' : 'GET', cache:'no-store', credentials:'same-origin',
        ...(refresh ? { headers:{'Content-Type':'application/json'}, body:'{}' } : {})
      }, 45000);
      if (radar !== pending || !data) return;
      if (!response.ok) throw new Error(result.error);
      radar = result;
      if (refresh) await request();
    } catch (error) {
      if (radar === pending) radar = { ...pending, pending:false, error:error.message, errorAt:Date.now() };
    } finally {
      if (data) renderRadar(radar, data.assets.filter(item => !selectedOwner || item.owner === selectedOwner));
      controls();
    }
  }
  $('#finance-radar-refresh').addEventListener('click', () => loadRadar(true));
  $('#finance-refresh').addEventListener('click', () => request());
  document.querySelectorAll('[data-finance-view]').forEach(button => button.addEventListener('click', () => { const target = button.dataset.financeView; if (target === 'asset' || target === 'transaction') clearEdit(target); view(target); }));
  function total(form, price, output = 'total') {
    const value = Number(form.elements.quantity.value) * Math.round(Number(form.elements[price].value) * 100) / 100;
    form.elements[output].value = Number.isFinite(value) ? money(value) : 'Valor inválido';
  }
  function transactionControls() {
    const fields = transactionForm.elements;
    const type = Number(fields.assetType.value);
    const choices = data?.assets.filter(asset => asset.assetType === type) || [];
    fields.assetId.disabled = busy || !data || choices.length === 0;
    transactionForm.querySelector('[type="submit"]').disabled = busy || !data || !choices.some(asset => asset.id === fields.assetId.value);
  }
  function updateTransactionAssets(selection = transactionForm.elements.assetId.value) {
    const fields = transactionForm.elements;
    const type = Number(fields.assetType.value);
    const choices = data?.assets.filter(asset => asset.assetType === type) || [];
    const placeholder = !type ? 'Selecione primeiro o tipo' : choices.length ? 'Selecione um ativo' : 'Nenhum ativo deste tipo';
    fields.assetId.replaceChildren(new Option(placeholder, ''));
    choices.forEach(asset => fields.assetId.add(new Option(`${asset.name} · ${subtypes[asset.subType]}`, asset.id)));
    fields.assetId.value = choices.some(asset => asset.id === selection) ? selection : '';
    $('#finance-transaction-asset-hint').textContent = !type ? 'Selecione primeiro o tipo de ativo.'
      : choices.length ? `Exibindo apenas ativos do tipo ${types[type]}.`
      : `Nenhum ativo do tipo ${types[type]} cadastrado. Cadastre um ativo ou escolha outro tipo.`;
    transactionControls();
  }
  assetForm.addEventListener('input', () => { assetRequestId = crypto.randomUUID(); if (editingAsset?.transactionCount) assetForm.elements.total.value = money(editingAsset.total); else total(assetForm, 'averagePrice'); marketFields(); });
  assetForm.elements.assetType.addEventListener('change', () => updateSubtypes(''));
  assetForm.elements.subType.addEventListener('change', marketFields);
  transactionForm.addEventListener('input', () => { transactionRequestId = crypto.randomUUID(); transactionControls(); total(transactionForm, 'unitPrice', 'value'); });
  transactionForm.elements.assetType.addEventListener('change', () => { transactionRequestId = crypto.randomUUID(); updateTransactionAssets(''); });
  transactionForm.elements.assetId.addEventListener('change', transactionControls);
  assetForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!data || busy) return;
    if (await request({ type: 'asset', operation: editingAsset ? 'update' : 'create', id: editingAsset?.id || assetRequestId, revision: editingAsset?.revision, owner: assetForm.elements.owner.value, assetType: Number(assetForm.elements.assetType.value), subType: Number(assetForm.elements.subType.value), name: assetForm.elements.name.value, symbol: assetForm.elements.symbol.value, quantity: Number(assetForm.elements.quantity.value), averagePrice: Number(assetForm.elements.averagePrice.value), currentPrice: assetForm.elements.currentPrice.value === '' ? null : Number(assetForm.elements.currentPrice.value), currentIncome: assetForm.elements.currentIncome.value === '' ? null : Number(assetForm.elements.currentIncome.value), entryDate: assetForm.elements.entryDate.value || null, exitDate: assetForm.elements.exitDate.value || null, availableForPropertyEntry: assetForm.elements.availableForPropertyEntry.checked })) {
      clearEdit('asset'); view('overview');
    }
  });
  transactionForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!data || busy) return;
    const fields = transactionForm.elements;
    if (await request({ type: 'transaction', operation: editingTransaction ? 'update' : 'create', id: editingTransaction?.id || transactionRequestId, revision: editingTransaction?.revision, owner: fields.owner.value, assetId: fields.assetId.value, transactionDate: fields.transactionDate.value, quantity: Number(fields.quantity.value), unitPrice: Number(fields.unitPrice.value) })) {
      clearEdit('transaction'); view('overview');
    }
  });
  $('#finance-asset-import-read').addEventListener('click', async () => {
    if (busy || !data) return;
    if (!assetImportForm.elements.owner.value) { message('Selecione quem é o proprietário dos ativos antes de ler o PDF.', true); assetImportForm.elements.owner.focus(); return; }
    const file = assetImportForm.elements.statement.files[0];
    const progress = $('#finance-asset-import-progress'); const bar = progress.querySelector('progress'); const label = progress.querySelector('span');
    try {
      busy = true; controls(); progress.hidden = false; bar.value = 0; label.textContent = 'Preparando leitura…'; message('');
      importedAssets = await readB3AssetsPdf(file, (value, text) => { bar.value = value; label.textContent = text; });
      renderAssetImport();
      if (!importedAssets.length) throw new Error('Nenhum ativo reconhecido. Confira se o PDF contém o extrato de posição da B3.');
    } catch (error) { importedAssets = []; renderAssetImport(); message(error.message || 'Não foi possível ler o PDF.', true); }
    finally { busy = false; controls(); }
  });
  $('#finance-asset-import-clear').addEventListener('click', () => { if (!busy) { clearAssetImport(); message(''); } });
  assetImportForm.addEventListener('submit', async event => {
    event.preventDefault(); if (busy || !data) return;
    const items = [...$('#finance-asset-import-items').rows].filter(tr => tr.querySelector('[data-field="selected"]').checked).map(tr => {
      const original = importedAssets[Number(tr.dataset.index)];
      const value = field => tr.querySelector(`[data-field="${field}"]`).value;
      return { ...original, id: crypto.randomUUID(), owner: assetImportForm.elements.owner.value, symbol: value('symbol').trim().toUpperCase(), name: value('name').trim(), quantity: Number(value('quantity')), currentPrice: Number(value('currentPrice')), total: Number(value('total')) };
    });
    if (!items.length) { message('Selecione ao menos um ativo para importar.', true); return; }
    if (new Set(items.map(item => `${item.symbol}\u0000${item.name}`)).size !== items.length) { message('Há ativos repetidos na seleção. Mantenha apenas uma linha para cada combinação de sigla e nome.', true); return; }
    if (await request({ type: 'asset-import', items })) { clearAssetImport(); view('overview'); message(`${items.length} ativo(s) importado(s) com sucesso.`); }
  });
  $('#logout-admin').addEventListener('click', () => {
    generation++; busy = false; data = null; radar = null; renderRadar(null, []); selectedAssetType = null; selectedOwner = '';
    undefinedAveragePriceAssetIds.clear();
    $('#finance-owner-filter').value = '';
    $('#finance-allocation-basis').value = 'purchase';
    $('#finance-filter-status').textContent = 'Exibindo todos os tipos de ativos.';
    $('#finance-filter-clear').hidden = true;
    clearEdit('asset'); clearEdit('transaction');
    clearAssetImport();
    $('#finance-monitor-rows').replaceChildren(); resetMonitor();
    $('#finance-asset-groups').replaceChildren(); $('#finance-assets-groups').replaceChildren(); $('#finance-history').replaceChildren();
    transactionForm.elements.assetId.replaceChildren();
    $('#finance-total-breakdown').replaceChildren();
    $('#finance-total-change').textContent = '—';
    $('#finance-property-entry-change').textContent = '—';
    $('#finance-property-entry-current').textContent = '—';
    $('#finance-property-entry-average').textContent = '—';
    $('#finance-total').textContent = '—'; $('#finance-average-total').textContent = '—'; $('#finance-income-total').textContent = '—'; $('#finance-count').textContent = '—';
    renderAllocation(); message(''); controls(); area(false); view('overview');
  });
  transactionForm.elements.transactionDate.value = todayInSaoPaulo();
  updateSubtypes();
  updateTransactionAssets();
  controls();
})();


function pdfImportSummary(label, group, updates, savedAssets, field) {
  const changed=[], unchanged=[], unconfirmed=[];
  for(const update of updates){
    const before=group.assets.find(asset=>asset.id===update.id);
    const saved=savedAssets?.find(asset=>asset.id===update.id);
    const name=`${before?.symbol||update.id} (${before?.owner||group.owner})`;
    if(!saved||Number(saved[field])!==Number(update[field]))unconfirmed.push(name);
    else if(Number(before[field])!==Number(saved[field]))changed.push(name);
    else unchanged.push(name);
  }
  return `${label} — ${group.owner}\n\n${changed.length} registro(s) atualizado(s).\n${changed.length?changed.join('\n'):'Nenhum valor foi alterado.'}\n\n${unchanged.length} registro(s) já tinham o mesmo valor.\n${group.assets.length-updates.length} registro(s) sem correspondência no PDF.${unconfirmed.length?'\n\nNão confirmados: '+unconfirmed.join(', '):''}`;
}
