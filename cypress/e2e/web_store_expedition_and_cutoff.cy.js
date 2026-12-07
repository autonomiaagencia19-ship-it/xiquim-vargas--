describe('Loja Online, Previsão com Horário de Corte, Retirada, Feriados e Expedição Web (E2E)', () => {
  const ts = Date.now();
  const testProduct = {
    nome: `Produto E2E Bloco6 ${ts}`,
    sku: `SKU-B6-${ts}`,
    preco_base: 100.0
  };
  const dailyClient = {
    nome: `Cliente Diario B6 ${ts}`,
    email: `b6.diario.${ts}@xiquim.local`,
    password: 'StorePass123!',
    telefone: '33999110001',
    endereco: 'Av. Brasil, 1000',
    bairro: 'Centro'
  };
  const fixedClient = {
    nome: `Cliente Rota Fixa B6 ${ts}`,
    email: `b6.fixo.${ts}@xiquim.local`,
    password: 'StorePass123!',
    telefone: '33999110002',
    endereco: 'Rua das Flores, 250',
    bairro: 'Altinópolis'
  };

  let adminToken = '';
  let dailyClientToken = '';
  let dailyClientId = '';
  let fixedClientToken = '';
  let testProductId = '';
  let hojeBrasilia = '';
  let futureHolidayIso = '';
  let createdOrderIds = {
    dailyDelivery: null,
    fixedDelivery: null,
    pickup: null,
    guard1: null,
    guard2: null,
    failOpen: null
  };

  const baseScheduleSegSex = [
    {
      dia: 1,
      dia_nome: 'Segunda-feira',
      ativo: true,
      motorista_id: null,
      motorista_nome: null,
      bairros: ['Centro', 'São Geraldo', 'Vila Mariana']
    },
    {
      dia: 2,
      dia_nome: 'Terça-feira',
      ativo: true,
      motorista_id: null,
      motorista_nome: null,
      bairros: ['Altinópolis', 'Centro', 'São Geraldo', 'Vila Mariana']
    },
    {
      dia: 3,
      dia_nome: 'Quarta-feira',
      ativo: true,
      motorista_id: null,
      motorista_nome: null,
      bairros: ['Centro', 'São Geraldo', 'Vila Mariana']
    },
    {
      dia: 4,
      dia_nome: 'Quinta-feira',
      ativo: true,
      motorista_id: null,
      motorista_nome: null,
      bairros: ['Centro', 'São Geraldo', 'Vila Mariana']
    },
    {
      dia: 5,
      dia_nome: 'Sexta-feira',
      ativo: true,
      motorista_id: null,
      motorista_nome: null,
      bairros: ['Centro', 'São Geraldo', 'Vila Mariana']
    },
    {
      dia: 6,
      dia_nome: 'Sábado',
      ativo: false,
      motorista_id: null,
      motorista_nome: null,
      bairros: []
    }
  ];

  function addDaysIso(isoDate, days) {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
  }

  function adminLoginUi() {
    cy.visit('/admin.html', {
      onBeforeLoad(win) {
        win.localStorage.removeItem('xv_token');
        win.localStorage.removeItem('xv_user');
      }
    });
    cy.get('input[name="email"]').first().clear().type('cypress@xiquim.local');
    cy.get('input[name="password"]').first().clear().type('CypressPass123!');
    cy.get('form').first().submit();
    cy.hash({ timeout: 15000 }).should('include', '#home');
    cy.get('#title', { timeout: 15000 }).should('contain', 'Visão Geral');
  }

  function storeLoginUi(email, password) {
    cy.visit('/loja.html', {
      onBeforeLoad(win) {
        win.localStorage.removeItem('xv_token');
        win.localStorage.removeItem('xv_user');
      }
    });
    cy.contains('button', 'Fazer Login', { timeout: 15000 }).click();
    cy.get('#roleLoginForm input[name="email"]').clear().type(email);
    cy.get('#roleLoginForm input[name="password"]').clear().type(password);
    cy.get('#roleLoginForm button.primary').click();
    cy.get('#storeProducts .product-card', { timeout: 15000 }).should('have.length.at.least', 1);
  }

  function addTestProductToStoreCart(qty = 2) {
    cy.get('#storeSearch').clear().type(testProduct.nome);
    cy.contains('#storeProducts .product-card', testProduct.nome, { timeout: 15000 }).within(() => {
      cy.get('.quantity-input').clear().type(String(qty));
      cy.contains('button', 'Adicionar').click();
    });
    cy.get('.cart-button').click();
    cy.get('.cart-drawer', { timeout: 10000 }).should('be.visible').and('contain', testProduct.nome);
  }

  function createWebOrderViaApi(token, clienteId, modalidade = 'ENTREGA') {
    return cy.request({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${token}`,
        'x-idempotency-key': `E2E-B6-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      },
      body: {
        cliente_id: clienteId,
        itens: [{ produto_id: testProductId, quantidade: 2 }],
        origem: 'WEB',
        forma_pagamento: 'PIX',
        modalidade_entrega: modalidade
      }
    }).then((res) => {
      expect(res.status).to.eq(201);
      return res.body.item;
    });
  }

  before(() => {
    // 1. Autenticar admin e configurar cronograma/regras determinísticos
    cy.request('POST', '/api/auth/login', {
      email: 'cypress@xiquim.local',
      password: 'CypressPass123!'
    }).then((res) => {
      expect(res.status).to.eq(200);
      adminToken = res.body.token;

      cy.request({
        method: 'GET',
        url: '/api/logistics/web-review-alerts',
        headers: { authorization: `Bearer ${adminToken}` }
      }).then((alertRes) => {
        hojeBrasilia = alertRes.body.hoje_brasilia;
        futureHolidayIso = addDaysIso(hojeBrasilia, 10);

        // Garantir cronograma Seg-Sex ativo (Sábado inativo) e sem feriados bloqueando hoje
        cy.request({
          method: 'POST',
          url: '/api/logistics/delivery-routes-config',
          headers: { authorization: `Bearer ${adminToken}` },
          body: {
            items: baseScheduleSegSex,
            schedule: baseScheduleSegSex,
            settings: {
              same_day_enabled: true,
              same_day_cutoff_weekday: '11:00',
              same_day_cutoff_saturday: '10:00',
              fixed_route_prev_day_cutoff: '14:00',
              holidays_enabled: true,
              holidays: [],
              review_alert_enabled: true,
              review_alert_interval_min: 15,
              review_alert_time_weekday: '11:30',
              review_alert_time_saturday: '10:30',
              pickup_enabled: true,
              pickup_hours_text: 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00',
              pickup_address_note: 'Retirada no balcão da loja física após confirmação da separação.'
            }
          }
        }).its('status').should('eq', 200);
      });

      // 2. Criar produto de teste dedicado com estoque alto
      cy.request({
        method: 'POST',
        url: '/api/products',
        headers: { authorization: `Bearer ${adminToken}` },
        body: {
          nome: testProduct.nome,
          sku: testProduct.sku,
          marca: 'Xiquim B6',
          unidade: 'UN',
          preco_base: testProduct.preco_base,
          preco_custo: 50.0,
          ativo: 1
        }
      }).then((prodRes) => {
        expect(prodRes.status).to.eq(201);
        testProductId = prodRes.body.item.id;

        cy.request({
          method: 'POST',
          url: `/api/stock/${testProductId}`,
          headers: { authorization: `Bearer ${adminToken}` },
          body: {
            tipo: 'ENTRADA',
            delta: 500,
            observacao: 'Carga inicial E2E Bloco 6'
          }
        }).its('status').should('eq', 200);
      });

      // 3. Registrar dois clientes Web: bairro diário (Centro) e bairro de rota fixa (Altinópolis)
      cy.request('POST', '/api/store/register', {
        nome: dailyClient.nome,
        email: dailyClient.email,
        password: dailyClient.password,
        telefone: dailyClient.telefone,
        endereco: dailyClient.endereco,
        bairro: dailyClient.bairro
      }).then((regRes) => {
        expect(regRes.status).to.eq(201);
        dailyClientToken = regRes.body.token;
        cy.request({
          method: 'GET',
          url: '/api/store/profile',
          headers: { authorization: `Bearer ${dailyClientToken}` }
        }).then((profRes) => {
          expect(profRes.status).to.eq(200);
          dailyClientId = profRes.body.item.cliente_id;
        });
      });

      cy.request('POST', '/api/store/register', {
        nome: fixedClient.nome,
        email: fixedClient.email,
        password: fixedClient.password,
        telefone: fixedClient.telefone,
        endereco: fixedClient.endereco,
        bairro: fixedClient.bairro
      }).then((regRes) => {
        expect(regRes.status).to.eq(201);
        fixedClientToken = regRes.body.token;
      });
    });
  });

  after(() => {
    if (!adminToken) return;
    // Cancelar pedidos criados na suíte E2E para não deixar pendências de revisão para outras suítes
    Object.values(createdOrderIds).filter(Boolean).forEach((oid) => {
      cy.request({
        method: 'POST',
        url: `/api/orders/${oid}/cancel`,
        headers: { authorization: `Bearer ${adminToken}` },
        body: { motivo: 'Limpeza pós-teste E2E Bloco 6' },
        failOnStatusCode: false
      });
    });
    // Garantir remoção de feriados temporários ao encerrar a suíte
    cy.request({
      method: 'POST',
      url: '/api/logistics/delivery-routes-config',
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        items: baseScheduleSegSex,
        schedule: baseScheduleSegSex,
        settings: {
          holidays_enabled: true,
          holidays: []
        }
      }
    });
  });

  it('Cenário 1 — Sábado Inativo vs. Ativo + Bairros Diários (Centro, São Geraldo, Vila Mariana)', () => {
    cy.on('window:confirm', () => true);
    cy.intercept('POST', '**/api/logistics/delivery-routes-config').as('saveSchedule');

    adminLoginUi();

    cy.get('button[data-view="logistics"]').click();
    cy.get('#title').should('contain', 'Logística');
    cy.contains('button', 'Ver / Configurar Cronograma Semanal').should('be.visible').click();
    cy.get('#deliveryRoutesDashboard', { timeout: 15000 }).should('be.visible');
    cy.contains('button', '2. Cronograma Semanal & Motoristas').should('be.visible').click();

    // Validar Sábado iniciando como Inativo e contador de bairros únicos cobertos
    cy.get('#deliveryCronogramaPanel').within(() => {
      cy.contains('small', 'Bairros Únicos em Dias Ativos')
        .closest('.card')
        .find('h2')
        .invoke('text')
        .then((txt) => {
          expect(parseInt(txt.trim(), 10)).to.be.at.least(3);
        });

      cy.contains('strong', 'Sábado')
        .closest('.card')
        .as('sabadoCard');
    });

    cy.get('@sabadoCard').should('contain', 'Inativo');
    cy.get('@sabadoCard').find('input[type="checkbox"]').should('not.be.checked');

    // Ligar toggle de Sábado, adicionar Centro e salvar
    cy.get('@sabadoCard').find('input[type="checkbox"]').check({ force: true });
    cy.get('#deliveryCronogramaPanel')
      .contains('strong', 'Sábado')
      .closest('.card')
      .should('contain', 'Ativo');

    cy.get('#deliv_select_bairro_5').select('Centro');
    cy.wait('@saveSchedule').its('response.statusCode').should('eq', 200);
    cy.get('#deliv_bairros_chips_5').should('contain', 'Centro');

    cy.get('.cronograma-save-btn').first().click();
    cy.wait('@saveSchedule').its('response.statusCode').should('eq', 200);

    cy.request('GET', '/api/delivery/forecast?bairro=Centro').then((res) => {
      expect(res.status).to.eq(200);
      expect(res.body.covered).to.eq(true);
      expect(res.body.active_days).to.include('sabado');
    });

    // Desligar toggle de Sábado, salvar novamente e confirmar restauração imediata para os 3 bairros diários
    cy.get('#deliveryCronogramaPanel')
      .contains('strong', 'Sábado')
      .closest('.card')
      .find('input[type="checkbox"]')
      .uncheck({ force: true });

    cy.get('#deliveryCronogramaPanel')
      .contains('strong', 'Sábado')
      .closest('.card')
      .should('contain', 'Inativo');

    cy.get('.cronograma-save-btn').first().click();
    cy.wait('@saveSchedule').its('response.statusCode').should('eq', 200);

    ['Centro', 'São Geraldo', 'Vila Mariana'].forEach((bairro) => {
      cy.request('GET', `/api/delivery/forecast?bairro=${encodeURIComponent(bairro)}`).then((res) => {
        expect(res.status).to.eq(200);
        expect(res.body.covered).to.eq(true);
        expect(res.body.is_daily).to.eq(true);
        expect(res.body.cutoff_time).to.eq('11:00');
        expect(res.body.active_days).to.not.include('sabado');
      });
    });
  });

  it('Cenário 2 — Checkout Loja Online (ENTREGA): bairro diário (11:00) e rota fixa (14:00)', () => {
    cy.on('window:confirm', () => true);

    // 2.1 Cliente de bairro diário (Centro — corte 11:00)
    cy.request('GET', '/api/delivery/forecast?bairro=Centro').then((fcRes) => {
      expect(fcRes.status).to.eq(200);
      expect(fcRes.body.is_daily).to.eq(true);
      expect(fcRes.body.cutoff_time).to.eq('11:00');
      const dailyForecast = fcRes.body;

      cy.intercept('GET', '**/api/delivery/forecast*').as('getDailyForecast');
      cy.intercept('POST', '**/api/orders').as('postDailyOrder');

      storeLoginUi(dailyClient.email, dailyClient.password);
      addTestProductToStoreCart(2);

      cy.wait('@getDailyForecast');
      cy.get('.store-delivery-mode-grid').should('be.visible');
      cy.get('.store-delivery-mode-card[data-mode="ENTREGA"]').should('have.class', 'active');
      cy.get('#storeCartModeDetails').should('contain', 'Conferência de Localização e Endereço');
      cy.get('#storeCartModeDetails').should('contain', dailyClient.endereco);
      cy.get('#storeCartModeDetails').should('contain', 'Centro');
      cy.get('#storeCartModeDetails .store-forecast-banner').should('contain', dailyForecast.label);
      cy.get('#storeCartModeDetails .store-forecast-rule').should('contain', '11:00');

      cy.get('#lojaPayment').select('PIX');
      cy.get('.cart-drawer').contains('button', 'Finalizar pedido').click();

      cy.get('#confirmDeliveryForecastModal', { timeout: 10000 }).should('be.visible');
      cy.get('#confirmDeliveryForecastModal').should('contain', dailyClient.endereco);
      cy.get('#confirmDeliveryForecastModal').should('contain', 'Centro');
      cy.get('#confirmDeliveryForecastModal').should('contain', dailyForecast.label);
      cy.get('#confirmDeliveryForecastModal').should('contain', '11:00');

      cy.get('#btnFinalConfirmOrder').click();
      cy.wait('@postDailyOrder').then((interception) => {
        expect(interception.response.statusCode).to.eq(201);
        createdOrderIds.dailyDelivery = interception.response.body.item.id;
        expect(interception.response.body.item.previsao_entrega_label).to.be.a('string').and.not.be.empty;
      });
      cy.get('#confirmDeliveryForecastModal').should('not.exist');

      // Confirmar em Meus Pedidos a previsão parseada Zero-DDL
      cy.contains('button.store-nav', 'Pedidos').click();
      cy.get('#storeMain .mobile-card', { timeout: 10000 })
        .first()
        .should('contain', 'Previsão de Entrega:')
        .and('contain', dailyForecast.label);
    });

    // 2.2 Cliente de bairro de rota fixa (Altinópolis — corte 14:00 do dia anterior)
    cy.request('GET', `/api/delivery/forecast?bairro=${encodeURIComponent('Altinópolis')}`).then((fcRes) => {
      expect(fcRes.status).to.eq(200);
      expect(fcRes.body.is_daily).to.eq(false);
      expect(fcRes.body.cutoff_time).to.eq('14:00');
      const fixedForecast = fcRes.body;

      cy.intercept('GET', '**/api/delivery/forecast*').as('getFixedForecast');
      cy.intercept('POST', '**/api/orders').as('postFixedOrder');

      storeLoginUi(fixedClient.email, fixedClient.password);
      addTestProductToStoreCart(2);

      cy.wait('@getFixedForecast');
      cy.get('#storeCartModeDetails').should('contain', 'Conferência de Localização e Endereço');
      cy.get('#storeCartModeDetails').should('contain', 'Altinópolis');
      cy.get('#storeCartModeDetails .store-forecast-banner').should('contain', fixedForecast.label);
      cy.get('#storeCartModeDetails .store-forecast-rule').should('contain', '14:00');

      cy.get('#lojaPayment').select('PIX');
      cy.get('.cart-drawer').contains('button', 'Finalizar pedido').click();

      cy.get('#confirmDeliveryForecastModal', { timeout: 10000 }).should('be.visible');
      cy.get('#confirmDeliveryForecastModal').should('contain', 'Altinópolis');
      cy.get('#confirmDeliveryForecastModal').should('contain', fixedForecast.label);
      cy.get('#confirmDeliveryForecastModal').should('contain', '14:00');

      cy.get('#btnFinalConfirmOrder').click();
      cy.wait('@postFixedOrder').then((interception) => {
        expect(interception.response.statusCode).to.eq(201);
        createdOrderIds.fixedDelivery = interception.response.body.item.id;
      });
      cy.get('#confirmDeliveryForecastModal').should('not.exist');

      cy.contains('button.store-nav', 'Pedidos').click();
      cy.get('#storeMain .mobile-card', { timeout: 10000 })
        .first()
        .should('contain', 'Previsão de Entrega:')
        .and('contain', fixedForecast.label);
    });
  });

  it('Cenário 3 — Checkout Loja Online (RETIRADA) c/ aviso de feriado futuro e isolamento na fila de caminhão', () => {
    cy.on('window:confirm', () => true);

    // Cadastrar feriado futuro (não hoje) para validar exibição do aviso na RETIRADA
    cy.request({
      method: 'POST',
      url: '/api/logistics/delivery-routes-config',
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        items: baseScheduleSegSex,
        schedule: baseScheduleSegSex,
        settings: {
          holidays_enabled: true,
          holidays: [{ data: futureHolidayIso, descricao: 'Feriado Futuro E2E', ativo: true }]
        }
      }
    }).its('status').should('eq', 200);

    cy.intercept('POST', '**/api/orders').as('postPickupOrder');

    storeLoginUi(dailyClient.email, dailyClient.password);
    addTestProductToStoreCart(2);

    // Alternar para Retirar na loja física
    cy.get('.store-delivery-mode-card[data-mode="RETIRADA"]').click();
    cy.get('.store-delivery-mode-card[data-mode="RETIRADA"]').should('have.class', 'active');

    // Validar horários de funcionamento e aviso de feriado futuro
    cy.get('#storeCartModeDetails .store-pickup-card')
      .should('be.visible')
      .and('contain', 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00');
    cy.get('#storeCartModeDetails .store-holiday-alert')
      .should('be.visible')
      .and('contain', 'Feriado Futuro E2E');

    cy.get('#lojaPayment').select('PIX');
    cy.get('.cart-drawer').contains('button', 'Finalizar pedido').click();

    cy.get('#confirmDeliveryForecastModal', { timeout: 10000 })
      .should('be.visible')
      .and('contain', 'Confirmar Retirada na Loja Física')
      .and('contain', 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00');

    cy.get('#btnFinalConfirmOrder').click();
    cy.wait('@postPickupOrder').then((interception) => {
      expect(interception.response.statusCode).to.eq(201);
      createdOrderIds.pickup = interception.response.body.item.id;
      expect(interception.response.body.item.modalidade_entrega).to.eq('RETIRADA');
    });

    // Confirmar selo Retirada na Loja em Meus Pedidos
    cy.contains('button.store-nav', 'Pedidos').click();
    cy.get('#storeMain .mobile-card', { timeout: 10000 })
      .first()
      .should('contain', 'Retirada na Loja')
      .and('contain', 'Horários para retirada:');

    // Confirmar via API que pedido RETIRADA NÃO aparece misturado na fila de caminhão
    cy.request({
      method: 'GET',
      url: '/api/logistics/grouped-orders',
      headers: { authorization: `Bearer ${adminToken}` }
    }).then((grpRes) => {
      expect(grpRes.status).to.eq(200);
      const allGroupedIds = [];
      (grpRes.body.grupos || []).forEach((g) => {
        (g.subgrupos || []).forEach((sg) => {
          (sg.pedidos || []).forEach((p) => allGroupedIds.push(p.id));
        });
      });
      (grpRes.body.em_rota || []).forEach((p) => allGroupedIds.push(p.id));
      expect(allGroupedIds).to.not.include(createdOrderIds.pickup);
    });
  });

  it('Cenário 4 — Expedição Loja Online + Seleção por Dia + PDFs (Lista e Pedidos Individuais)', () => {
    cy.on('window:confirm', () => true);

    // Remover o feriado futuro antes da expedição para não afetar previsões
    cy.request({
      method: 'POST',
      url: '/api/logistics/delivery-routes-config',
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        items: baseScheduleSegSex,
        schedule: baseScheduleSegSex,
        settings: { holidays_enabled: true, holidays: [] }
      }
    });

    // Reagendar ambos pedidos de entrega do Cenário 2 para hoje (garantindo agrupamento no mesmo dia)
    // e aprovar quaisquer outros pedidos web pendentes de hoje após abrir a aba
    cy.intercept('GET', '**/api/logistics/web-expedition').as('getWebExp');
    cy.intercept('POST', '**/api/logistics/orders/batch-approve-separation').as('approveBatch');

    adminLoginUi();

    cy.get('button[data-view="logistics"]').click();
    cy.contains('button', 'Ver / Configurar Cronograma Semanal').click();
    cy.get('#deliveryRoutesDashboard', { timeout: 15000 }).should('be.visible');
    cy.wait('@getWebExp');
    cy.contains('button', '4. Expedição Loja Online').click();
    cy.get('#webExpedicaoTabRoot', { timeout: 15000 }).should('be.visible');

    // Aprovar os pedidos pendentes de entrega criados no Cenário 2 pela própria UI
    cy.contains('#webExpedicaoTabRoot .panel', '1. Aguardando Triagem').within(() => {
      cy.contains('.web-exp-order-card', dailyClient.nome)
        .contains('button', 'Aprovar p/ Separação')
        .click();
    });
    cy.wait('@approveBatch').its('response.statusCode').should('eq', 200);
    cy.wait('@getWebExp');
    cy.window().its('_webExpActionLock').should('eq', false);

    cy.contains('#webExpedicaoTabRoot .panel', '1. Aguardando Triagem').within(() => {
      cy.contains('.web-exp-order-card', fixedClient.nome)
        .contains('button', 'Aprovar p/ Separação')
        .should('not.be.disabled')
        .click();
    });
    cy.wait('@approveBatch').its('response.statusCode').should('eq', 200);
    cy.wait('@getWebExp');
    cy.window().its('_webExpActionLock').should('eq', false);

    // Validar que o pedido RETIRADA permaneceu isolado na Seção 3 (Retirada na Loja Física)
    cy.contains('#webExpedicaoTabRoot .panel', '3. Retirada na Loja Física')
      .should('contain', dailyClient.nome);
    cy.contains('#webExpedicaoTabRoot .panel', '2. Entregas Web em Separação')
      .should('be.visible');

    // Marcar "Selecionar todos do dia" no primeiro grupo de entregas em separação
    cy.get('.web-exp-day-card').first().within(() => {
      cy.get('.web-exp-day-master-cb').check({ force: true });
      cy.get('.web-exp-order-cb').each(($cb) => {
        cy.wrap($cb).should('be.checked');
      });
    });

    // Garantir que nenhuma ordem RETIRADA foi incluída na seleção
    cy.window().then((win) => {
      expect(win._webExpSelectedIds.size).to.be.at.least(1);
      expect(win._webExpSelectedIds.has(createdOrderIds.pickup)).to.eq(false);
    });

    // Interceptar e gerar Lista de Carregamento (PDF)
    cy.intercept('POST', '**/api/logistics/loading-list/pdf').as('loadingListPdf');
    cy.intercept('POST', '**/api/logistics/loading-list/orders-pdf').as('ordersPdf');

    cy.get('#btnWebExpLoadingPdf').should('not.be.disabled').click();
    // Caso exista outro pedido de hoje ainda em triagem na base de testes, confirmar se o guarda abrir
    cy.get('body').then(($body) => {
      if ($body.find('#webPreExpeditionGuardModal').length > 0) {
        cy.get('#btnWebGuardProceedAnyway').click();
      }
    });
    cy.wait('@loadingListPdf').then((interception) => {
      expect(interception.response.statusCode).to.eq(200);
      expect(interception.response.headers['content-type']).to.include('application/pdf');
    });
    cy.get('#xvPdfModal', { timeout: 15000 }).should('be.visible');
    cy.get('#xvPdfModal').contains('button', 'Fechar').click();
    cy.get('#xvPdfModal').should('not.exist');

    // Interceptar e acionar Imprimir Pedidos Individuais (PDF)
    cy.get('#btnWebExpOrdersPdf').should('not.be.disabled').click();
    cy.get('body').then(($body) => {
      if ($body.find('#webPreExpeditionGuardModal').length > 0) {
        cy.get('#btnWebGuardProceedAnyway').click();
      }
    });
    cy.wait('@ordersPdf').then((interception) => {
      expect(interception.response.statusCode).to.eq(200);
      expect(interception.response.headers['content-type']).to.include('application/pdf');
    });
    cy.get('#xvPdfModal', { timeout: 15000 }).should('be.visible');
    cy.get('#xvPdfModal').contains('button', 'Fechar').click();
    cy.get('#xvPdfModal').should('not.exist');
  });

  it('Cenário 5 — Alerta Proativo, Guarda Pré-Expedição, Calendário Real de Feriados e Zero Termos Proibidos', () => {
    cy.on('window:confirm', () => true);

    // Garantir 2 pedidos WEB + ENTREGA em SEPARACAO previstos exatamente para hoje (independente do horário)
    createWebOrderViaApi(dailyClientToken, dailyClientId, 'ENTREGA').then((ord1) => {
      createdOrderIds.guard1 = ord1.id;
      createWebOrderViaApi(dailyClientToken, dailyClientId, 'ENTREGA').then((ord2) => {
        createdOrderIds.guard2 = ord2.id;

        cy.request({
          method: 'POST',
          url: '/api/logistics/orders/batch-approve-separation',
          headers: { authorization: `Bearer ${adminToken}` },
          body: { pedido_ids: [createdOrderIds.guard1, createdOrderIds.guard2] }
        }).its('status').should('eq', 200);

        [createdOrderIds.guard1, createdOrderIds.guard2].forEach((oid) => {
          cy.request({
            method: 'POST',
            url: `/api/logistics/orders/${oid}/reschedule-forecast`,
            headers: { authorization: `Bearer ${adminToken}` },
            body: {
              nova_data: hojeBrasilia,
              motivo: 'Reagendamento deterministico para teste E2E de guarda e alerta'
            }
          }).its('status').should('eq', 200);
        });
      });
    });

    // Abrir Torre e validar Alerta Proativo (#webReviewAlertModal) + política zero termos proibidos
    adminLoginUi();

    cy.get('#webReviewAlertModal', { timeout: 10000 }).should('be.visible');
    cy.get('#webReviewAlertModal').invoke('text').then((txt) => {
      expect(txt).to.not.match(/atrasad[oa]?|atraso|overdue/i);
    });

    // Navegar pelo botão do modal direto para 4. Expedição Loja Online
    cy.get('#webReviewAlertModal .web-review-btn-go').click();
    cy.get('#webReviewAlertModal').should('not.exist');
    cy.get('#webExpedicaoTabRoot', { timeout: 15000 }).should('be.visible');
    cy.get('#webExpedicaoTabRoot').invoke('text').then((txt) => {
      expect(txt).to.not.match(/atrasad[oa]?|atraso|overdue/i);
    });

    // No grupo de hoje, selecionar todos e desmarcar 1 pedido de hoje para acionar o Guarda Pré-Expedição
    cy.get(`.web-exp-day-card[data-day-key="${hojeBrasilia}"]`).should('be.visible').within(() => {
      cy.get('.web-exp-day-master-cb').check({ force: true });
      cy.get('.web-exp-order-cb').should('have.length.at.least', 2);
      cy.get(`.web-exp-order-cb[value="${createdOrderIds.guard2}"]`).uncheck({ force: true });
    });

    cy.intercept('POST', '**/api/logistics/loading-list/pdf').as('guardPdf');
    cy.get('#btnWebExpLoadingPdf').click();

    // Confirmar abertura do Guarda Pré-Expedição e ausência dos termos proibidos
    cy.get('#webPreExpeditionGuardModal', { timeout: 10000 }).should('be.visible');
    cy.get('#webPreExpeditionGuardModal').invoke('text').then((txt) => {
      expect(txt).to.not.match(/atrasad[oa]?|atraso|overdue/i);
    });

    // Incluir pedidos em separação em 1 clique e confirmar PDF
    cy.get('#btnWebGuardIncludeSep').click();
    cy.get('#webPreExpeditionGuardModal').should('not.exist');
    cy.wait('@guardPdf').then((interception) => {
      expect(interception.response.statusCode).to.eq(200);
      expect(interception.request.body.pedido_ids).to.include(createdOrderIds.guard2);
    });
    cy.get('#xvPdfModal', { timeout: 15000 }).should('be.visible');
    cy.get('#xvPdfModal').contains('button', 'Fechar').click();

    // Na sub-aba 2. Cronograma Semanal & Motoristas, testar Calendário Real de Feriados
    cy.contains('button', '2. Cronograma Semanal & Motoristas').click();
    cy.get('#holidayCalendarSectionHost', { timeout: 10000 }).should('be.visible');

    // Navegar entre meses
    cy.get('#holidayCalendarSectionHost .holiday-cal-title').invoke('text').then((initialMonth) => {
      cy.contains('#holidayCalendarSectionHost button', 'Próximo mês').click();
      cy.get('#holidayCalendarSectionHost .holiday-cal-title').invoke('text').should('not.eq', initialMonth);
      cy.contains('#holidayCalendarSectionHost button', 'Mês anterior').click();
      cy.get('#holidayCalendarSectionHost .holiday-cal-title').invoke('text').should('eq', initialMonth);
    });

    // Clicar em um dia do calendário para pré-preencher a data e depois voltar para Hoje
    cy.get('#holidayCalendarSectionHost .holiday-calendar-grid button.holiday-day-cell:not(.holiday-day-today)')
      .first()
      .click();
    cy.get('#newHolidayDate').invoke('val').should('not.eq', '');

    cy.contains('#holidayCalendarSectionHost button', 'Hoje').click();
    cy.get('#newHolidayDate').should('have.value', hojeBrasilia);

    // Adicionar feriado de hoje manualmente, alternar toggle Ativo/Inativo, salvar e validar impacto
    cy.get('#newHolidayDesc').clear().type('Feriado Hoje E2E');
    cy.contains('#holidayCalendarSectionHost button', '+ Adicionar Feriado').click();
    cy.get('#holidayCalendarSectionHost .holiday-list-item').should('contain', 'Feriado Hoje E2E');

    // Alternar toggle Ativo -> Inativo -> Ativo na mão
    cy.contains('#holidayCalendarSectionHost .holiday-list-item', 'Feriado Hoje E2E').within(() => {
      cy.get('input[type="checkbox"]').should('be.checked').uncheck({ force: true });
    });
    cy.contains('#holidayCalendarSectionHost .holiday-list-item', 'Feriado Hoje E2E').should('contain', 'Inativo');
    cy.contains('#holidayCalendarSectionHost .holiday-list-item', 'Feriado Hoje E2E').within(() => {
      cy.get('input[type="checkbox"]').check({ force: true });
    });
    cy.contains('#holidayCalendarSectionHost .holiday-list-item', 'Feriado Hoje E2E').should('contain', 'Ativo');

    cy.intercept('POST', '**/api/logistics/delivery-routes-config').as('saveHoliday');
    cy.get('.cronograma-save-btn').first().click();
    cy.wait('@saveHoliday').its('response.statusCode').should('eq', 200);

    // Confirmar impacto na previsão (hoje bloqueado) e suppressed_by_holiday: true
    cy.request('GET', '/api/delivery/forecast?bairro=Centro').then((fcRes) => {
      expect(fcRes.status).to.eq(200);
      expect(fcRes.body.is_today).to.eq(false);
      expect(fcRes.body.data_prevista).to.not.eq(hojeBrasilia);
    });

    cy.request({
      method: 'GET',
      url: '/api/logistics/web-review-alerts',
      headers: { authorization: `Bearer ${adminToken}` }
    }).then((alRes) => {
      expect(alRes.status).to.eq(200);
      expect(alRes.body.is_holiday_today).to.eq(true);
      expect(alRes.body.suppressed_by_holiday).to.eq(true);
    });

    // Limpar o feriado de hoje para não impactar testes subsequentes
    cy.contains('#holidayCalendarSectionHost .holiday-list-item', 'Feriado Hoje E2E')
      .contains('button', 'Remover')
      .click();
    cy.get('.cronograma-save-btn').first().click();
    cy.wait('@saveHoliday').its('response.statusCode').should('eq', 200);

    cy.request({
      method: 'GET',
      url: '/api/logistics/web-review-alerts',
      headers: { authorization: `Bearer ${adminToken}` }
    }).then((alRes) => {
      expect(alRes.status).to.eq(200);
      expect(alRes.body.suppressed_by_holiday).to.eq(false);
    });
  });

  it('Cenário 6 — Resiliência & Fail-Open (Loja Online + Guarda Pré-Expedição na Torre)', () => {
    cy.on('window:confirm', () => true);

    // 6.1 Loja Online Fail-Open quando GET /api/delivery/forecast retorna HTTP 500
    cy.intercept('GET', '**/api/delivery/forecast*', {
      statusCode: 500,
      body: { error: 'fail' }
    }).as('forecast500');
    cy.intercept('POST', '**/api/orders').as('orderFailOpen');

    storeLoginUi(dailyClient.email, dailyClient.password);
    addTestProductToStoreCart(2);

    cy.wait('@forecast500');
    cy.get('#storeCartModeDetails .store-forecast-banner--failopen')
      .should('be.visible')
      .and('contain', 'confirmada automaticamente');

    cy.get('#lojaPayment').select('PIX');
    cy.get('.cart-drawer').contains('button', 'Finalizar pedido').click();

    cy.get('#confirmDeliveryForecastModal', { timeout: 10000 }).should('be.visible');
    cy.get('#btnFinalConfirmOrder').click();
    cy.wait('@orderFailOpen').then((interception) => {
      expect(interception.response.statusCode).to.eq(201);
      createdOrderIds.failOpen = interception.response.body?.item?.id || null;
    });
    cy.get('#confirmDeliveryForecastModal').should('not.exist');

    // 6.2 Torre Fail-Open quando GET /api/logistics/web-review-alerts retorna HTTP 500
    adminLoginUi();

    cy.get('button[data-view="logistics"]').click();
    cy.contains('button', 'Ver / Configurar Cronograma Semanal').click();
    cy.get('#deliveryRoutesDashboard', { timeout: 15000 }).should('be.visible');
    cy.contains('button', '4. Expedição Loja Online').click();
    cy.get('#webExpedicaoTabRoot', { timeout: 15000 }).should('be.visible');

    // Selecionar 1 pedido em separação
    cy.get('.web-exp-order-cb').first().check({ force: true });

    cy.intercept('GET', '**/api/logistics/web-review-alerts*', {
      statusCode: 500,
      body: { error: 'fail' }
    }).as('alerts500');
    cy.intercept('POST', '**/api/logistics/loading-list/pdf').as('loadingPdfFailOpen');

    cy.get('#btnWebExpLoadingPdf').should('not.be.disabled').click();
    cy.wait('@alerts500');
    cy.wait('@loadingPdfFailOpen').then((interception) => {
      expect(interception.response.statusCode).to.eq(200);
      expect(interception.response.headers['content-type']).to.include('application/pdf');
    });
    cy.get('#xvPdfModal', { timeout: 15000 }).should('be.visible');
    cy.get('#xvPdfModal').contains('button', 'Fechar').click();
  });
});
