(function () {
  "use strict";

  var CONFIG_PATH = "coolify.config.json";
  var AVATAR_GRADIENTS = [
    ["#72d5fd", "#2a9ef1"],
    ["#a0de7e", "#54cb68"],
    ["#ffc76a", "#ffa85c"],
    ["#ff885e", "#ff516a"],
    ["#e0a2f3", "#d669ed"],
    ["#82b1ff", "#665fff"]
  ];

  var runtime = {
    apiBase: "",
    apiKey: "",
    deploy: null
  };

  var queryInput = document.querySelector('input[name="query"]');
  var clearButton = document.querySelector(".js-form-clear");
  var resultWrap = document.querySelector(".js-results");
  var emptyWrap = document.querySelector(".js-results-empty");
  var emptyHelp = document.querySelector(".js-results-empty-help");
  var statusNode = document.querySelector("#coolify-status");

  var deploySection = document.querySelector("#deploy-section");
  var deployForm = document.querySelector("#deploy-form");
  var deployFieldsNode = document.querySelector("#deploy-fields");
  var deployStatusNode = document.querySelector("#deploy-status");
  var hasServiceUi = !!(queryInput && clearButton && resultWrap && emptyWrap && emptyHelp && statusNode);
  var hasDeployUi = !!(deploySection && deployForm && deployFieldsNode && deployStatusNode);

  function setLoadStatus(message, isError) {
    if (!statusNode) {
      return;
    }
    statusNode.textContent = message;
    statusNode.style.color = isError ? "#ff5863" : "";
  }

  function setDeployStatus(message, isError) {
    if (!deployStatusNode) {
      return;
    }
    deployStatusNode.textContent = message;
    deployStatusNode.style.color = isError ? "#ff5863" : "";
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function normalizeApiBaseUrl(input) {
    var value = String(input || "").trim();
    if (!value) {
      return "";
    }
    value = value.replace(/\/+$/, "");

    if (/\/api\/v\d+$/i.test(value)) {
      return value;
    }

    return value + "/api/v1";
  }

  function getDashboardBase(apiBase) {
    return apiBase.replace(/\/api\/v\d+$/i, "");
  }

  function apiRequest(method, path, body) {
    var options = {
      method: method,
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + runtime.apiKey
      }
    };

    if (body !== undefined) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }

    return fetch(runtime.apiBase + path, options).then(function (res) {
      return res.text().then(function (text) {
        var data = {};

        try {
          data = text ? JSON.parse(text) : {};
        } catch (_error) {
          data = { message: text || "Unexpected response." };
        }

        if (!res.ok) {
          var msg = data.message || data.error || ("Request failed with status " + res.status);
          throw new Error(msg);
        }

        return data;
      });
    });
  }

  function toArray(payload) {
    if (Array.isArray(payload)) {
      return payload;
    }
    if (payload && Array.isArray(payload.data)) {
      return payload.data;
    }
    if (payload && Array.isArray(payload.services)) {
      return payload.services;
    }
    return [];
  }

  function stringToColorIndex(value) {
    var seed = 0;
    var i;

    for (i = 0; i < value.length; i += 1) {
      seed = (seed + value.charCodeAt(i) * (i + 1)) % AVATAR_GRADIENTS.length;
    }

    return seed;
  }

  function makeAvatarDataUri(label) {
    var clean = String(label || "S").trim();
    var letter = (clean.charAt(0) || "S").toUpperCase();
    var palette = AVATAR_GRADIENTS[stringToColorIndex(clean)];

    var svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop stop-color='" + palette[0] + "'/><stop offset='1' stop-color='" + palette[1] + "'/></linearGradient></defs><rect width='100' height='100' fill='url(%23g)'/><text x='50' y='64' text-anchor='middle' font-size='42' font-family='Arial' fill='white'>" + letter + "</text></svg>";

    return "data:image/svg+xml," + encodeURIComponent(svg);
  }

  function normalizeMappedUrl(input) {
    var value = String(input || "").trim();

    if (!value) {
      return null;
    }

    value = value.replace(/^['"`]+|['"`]+$/g, "");

    if (!value || value.indexOf("${") !== -1 || value.indexOf("{{") !== -1) {
      return null;
    }

    if (/^https?:\/\//i.test(value)) {
      return value;
    }

    if (/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(value)) {
      return "https://" + value;
    }

    return null;
  }

  function collectUrl(set, raw) {
    var normalized = normalizeMappedUrl(raw);
    if (normalized) {
      set.add(normalized);
    }
  }

  function parseMappedUrlsFromText(set, text) {
    if (!text) {
      return;
    }

    var content = String(text);
    var match;
    var urlRegex = /https?:\/\/[^\s"'`,)]+/gi;
    var hostRegex = /Host(?:SNI)?\(([^)]*)\)/gi;
    var fqdnRegex = /SERVICE_FQDN_[A-Z0-9_]+\s*[:=]\s*['"]?([^\s'"#]+)/gi;

    while ((match = urlRegex.exec(content)) !== null) {
      collectUrl(set, match[0]);
    }

    while ((match = hostRegex.exec(content)) !== null) {
      match[1].split(",").forEach(function (token) {
        collectUrl(set, token);
      });
    }

    while ((match = fqdnRegex.exec(content)) !== null) {
      collectUrl(set, match[1]);
    }
  }

  function extractMappedUrls(service) {
    var set = new Set();

    if (Array.isArray(service.applications)) {
      service.applications.forEach(function (app) {
        if (!app) {
          return;
        }
        collectUrl(set, app.fqdn);
        collectUrl(set, app.url);
      });
    }

    [
      service.url,
      service.urls,
      service.fqdn,
      service.fqdns,
      service.domains,
      service.public_url,
      service.public_urls
    ].forEach(function (value) {
      if (Array.isArray(value)) {
        value.forEach(function (item) {
          collectUrl(set, item);
        });
        return;
      }
      collectUrl(set, value);
    });

    parseMappedUrlsFromText(set, service.docker_compose_raw);
    parseMappedUrlsFromText(set, service.docker_compose);

    return Array.from(set);
  }

  function extractMappedUrlsFromEnvs(payload) {
    var envs = toArray(payload);
    var set = new Set();

    envs.forEach(function (env) {
      var key = String(env.key || env.name || "").toUpperCase();
      var value = env.value || env.real_value || env.default_value || "";

      if (/(FQDN|URL|DOMAIN|HOST)/.test(key)) {
        String(value).split(/[\s,]+/).forEach(function (token) {
          collectUrl(set, token);
        });
      }

      parseMappedUrlsFromText(set, value);
    });

    return Array.from(set);
  }

  function rowDescription(service) {
    return service.status || "unknown";
  }

  function statusIcon(status) {
    var normalized = String(status || "").toLowerCase();

    if (normalized === "running:healthy") {
      return "🟢";
    }
    if (normalized.indexOf("exited") !== -1) {
      return "🔴";
    }
    if (normalized.indexOf("unhealthy") !== -1 || normalized.indexOf("degrading") !== -1) {
      return "🟡";
    }

    return "🟡";
  }

  function createServiceRow(service, dashboardBase) {
    var urls = service.mappedUrls || [];
    var primaryUrl = urls[0] || "";
    var type = service.service_type || "service";
    var icon = statusIcon(service.status);
    var description = primaryUrl || rowDescription(service);
    var href = primaryUrl || dashboardBase || "#";

    var row = document.createElement("a");
    row.className = "tm-row tm-row-link";
    row.href = href;
    row.target = "_blank";
    row.rel = "noopener";

    if (!primaryUrl) {
      row.addEventListener("click", function (event) {
        event.preventDefault();
      });
    }

    var pic = document.createElement("img");
    pic.className = "tm-row-pic tm-row-pic-user";
    pic.src = makeAvatarDataUri(type);
    pic.alt = type + " avatar";

    var content = document.createElement("div");

    var value = document.createElement("div");
    value.className = "tm-row-value";
    value.textContent = type + " ▫️▫️▫️ " + icon;

    var sub = document.createElement("div");
    sub.className = "tm-row-description";
    sub.textContent = description;

    content.appendChild(value);
    content.appendChild(sub);

    row.appendChild(pic);
    row.appendChild(content);

    return row;
  }

  function listRows() {
    return Array.prototype.slice.call(document.querySelectorAll(".tm-row.tm-row-link"));
  }

  function setEmptyMessage(text) {
    if (!emptyHelp) {
      return;
    }
    emptyHelp.textContent = text;
  }

  function filterRows() {
    if (!hasServiceUi) {
      return;
    }
    var value = queryInput.value || "";
    var normalized = value.toLowerCase().trim();
    var rows = listRows();
    var visibleCount = 0;

    rows.forEach(function (row) {
      var visible = !normalized || row.textContent.toLowerCase().indexOf(normalized) !== -1;
      row.classList.toggle("hidden", !visible);
      if (visible) {
        visibleCount += 1;
      }
    });

    var showNoResult = normalized.length > 0 && visibleCount === 0;
    emptyWrap.classList.toggle("hidden", !showNoResult);

    if (showNoResult) {
      setEmptyMessage('There were no results for "' + value + '"');
    }
  }

  function renderServices(services, dashboardBase) {
    if (!hasServiceUi) {
      return;
    }
    while (resultWrap.firstChild) {
      resultWrap.removeChild(resultWrap.firstChild);
    }

    var addRow = document.createElement("a");
    addRow.className = "tm-row tm-row-add js-dashboard-link";
    addRow.target = "_blank";
    addRow.rel = "noopener";
    addRow.href = dashboardBase || "#";
    addRow.innerHTML = "<span class='tm-icon'></span><span>Open Coolify Dashboard</span>";
    resultWrap.appendChild(addRow);

    services.forEach(function (service) {
      resultWrap.appendChild(createServiceRow(service, dashboardBase));
    });

    if (services.length === 0) {
      emptyWrap.classList.remove("hidden");
      setEmptyMessage("No services found for this Coolify account.");
    } else {
      emptyWrap.classList.add("hidden");
      setEmptyMessage("");
    }

    filterRows();
  }

  function fetchServices() {
    return apiRequest("GET", "/services").then(function (payload) {
      return toArray(payload);
    });
  }

  function fetchServiceByUuid(uuid) {
    return apiRequest("GET", "/services/" + encodeURIComponent(uuid));
  }

  function waitForServiceHealthy(uuid, options) {
    var timeoutMs = options && options.timeoutMs ? options.timeoutMs : 120000;
    var intervalMs = options && options.intervalMs ? options.intervalMs : 4000;
    var startedAt = Date.now();

    function poll() {
      return fetchServiceByUuid(uuid).then(function (service) {
        var status = String(service.status || "").toLowerCase();

        if (status === "running:healthy") {
          return service;
        }

        if (Date.now() - startedAt > timeoutMs) {
          throw new Error("Timed out waiting for service to become healthy. Last status: " + (service.status || "unknown"));
        }

        setDeployStatus("Service created. Current status: " + (service.status || "unknown") + ". Waiting for healthy...", false);
        return sleep(intervalMs).then(poll);
      });
    }

    return poll();
  }

  function enrichServiceWithUrls(service) {
    var mappedUrls = extractMappedUrls(service);

    if (mappedUrls.length > 0 || !service.uuid) {
      service.mappedUrls = mappedUrls;
      return Promise.resolve(service);
    }

    return apiRequest("GET", "/services/" + encodeURIComponent(service.uuid) + "/envs")
      .then(function (payload) {
        var envUrls = extractMappedUrlsFromEnvs(payload);
        service.mappedUrls = envUrls;
        return service;
      })
      .catch(function () {
        service.mappedUrls = [];
        return service;
      });
  }

  function loadServices() {
    if (!hasServiceUi) {
      return Promise.resolve();
    }

    if (!runtime.apiBase || !runtime.apiKey) {
      setLoadStatus("Coolify API config is incomplete.", true);
      return Promise.resolve();
    }

    setLoadStatus("Loading services from Coolify...", false);

    return fetchServices()
      .then(function (services) {
        return Promise.all(
          services.map(function (service) {
            return enrichServiceWithUrls(service);
          })
        );
      })
      .then(function (services) {
        renderServices(services, getDashboardBase(runtime.apiBase));
        setLoadStatus("Loaded " + services.length + " services.", false);
      })
      .catch(function (error) {
        setLoadStatus(error.message || "Failed to load services.", true);
      });
  }

  function normalizeDeployConfig(rawDeploy) {
    if (!rawDeploy || typeof rawDeploy !== "object") {
      return null;
    }

    var rawFields = Array.isArray(rawDeploy.userFields)
      ? rawDeploy.userFields
      : (Array.isArray(rawDeploy.user_fields) ? rawDeploy.user_fields : []);

    var fields = rawFields.slice(0, 3).map(function (field, index) {
      return {
        key: String(field.key || field.id || ("FIELD_" + (index + 1))).trim(),
        label: String(field.label || field.key || ("Field " + (index + 1))),
        placeholder: String(field.placeholder || ""),
        type: String(field.type || "text"),
        required: field.required !== false
      };
    }).filter(function (field) {
      return !!field.key;
    });

    if (fields.length === 0) {
      return null;
    }

    return {
      composeTemplatePath: String(rawDeploy.composeTemplatePath || rawDeploy.compose_template_path || "docker-compose.yml"),
      serverUuid: String(rawDeploy.serverUuid || rawDeploy.server_uuid || ""),
      projectUuid: String(rawDeploy.projectUuid || rawDeploy.project_uuid || ""),
      environmentName: String(rawDeploy.environmentName || rawDeploy.environment_name || ""),
      environmentUuid: String(rawDeploy.environmentUuid || rawDeploy.environment_uuid || ""),
      destinationUuid: String(rawDeploy.destinationUuid || rawDeploy.destination_uuid || ""),
      type: rawDeploy.type ? String(rawDeploy.type) : "",
      nameTemplate: String(rawDeploy.nameTemplate || rawDeploy.name_template || "service-{{CLIENT_SLUG}}"),
      description: String(rawDeploy.description || ""),
      instantDeploy: rawDeploy.instantDeploy !== undefined ? !!rawDeploy.instantDeploy : !!rawDeploy.instant_deploy,
      forceDomainOverride: rawDeploy.forceDomainOverride !== undefined ? !!rawDeploy.forceDomainOverride : !!rawDeploy.force_domain_override,
      constants: rawDeploy.constants && typeof rawDeploy.constants === "object" ? rawDeploy.constants : {},
      urls: Array.isArray(rawDeploy.urls) ? rawDeploy.urls : [],
      fields: fields
    };
  }

  function loadConfig() {
    return fetch(CONFIG_PATH, { cache: "no-store" })
      .then(function (res) {
        if (!res.ok) {
          throw new Error("Failed to load " + CONFIG_PATH + " (HTTP " + res.status + ").");
        }
        return res.json();
      })
      .then(function (cfg) {
        runtime.apiBase = normalizeApiBaseUrl(cfg.baseUrl || cfg.base_url || "");
        runtime.apiKey = String(cfg.apiKey || cfg.api_key || "").trim();
        runtime.deploy = normalizeDeployConfig(cfg.deploy);

        if (!runtime.apiBase || !runtime.apiKey) {
          throw new Error("Invalid " + CONFIG_PATH + ". Expected: { \"baseUrl\": \"...\", \"apiKey\": \"...\" }");
        }
      });
  }

  function templateString(input, vars) {
    return String(input).replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, function (_m, key) {
      if (Object.prototype.hasOwnProperty.call(vars, key)) {
        return String(vars[key]);
      }
      return "";
    });
  }

  function templateDeep(value, vars) {
    if (typeof value === "string") {
      return templateString(value, vars);
    }
    if (Array.isArray(value)) {
      return value.map(function (item) {
        return templateDeep(item, vars);
      });
    }
    if (value && typeof value === "object") {
      var output = {};
      Object.keys(value).forEach(function (key) {
        output[key] = templateDeep(value[key], vars);
      });
      return output;
    }
    return value;
  }

  function buildComposeVariables(deployCfg, userValues) {
    var vars = {};

    Object.keys(userValues).forEach(function (key) {
      vars[key] = String(userValues[key]);
    });

    var renderedConstants = templateDeep(deployCfg.constants || {}, vars);

    Object.keys(renderedConstants).forEach(function (key) {
      vars[key] = String(renderedConstants[key]);
    });

    return vars;
  }

  function resolveComposeTemplate(template, vars) {
    var missing = [];

    var resolved = template.replace(/\$\{([A-Za-z0-9_]+)(:-([^}]*))?\}/g, function (_match, key, _chunk, defaultValue) {
      if (Object.prototype.hasOwnProperty.call(vars, key) && String(vars[key]).length > 0) {
        return String(vars[key]);
      }
      if (defaultValue !== undefined) {
        return defaultValue;
      }
      missing.push(key);
      return "";
    });

    return {
      resolved: resolved,
      missing: Array.from(new Set(missing))
    };
  }

  function toBase64Utf8(input) {
    var bytes = new TextEncoder().encode(input);
    var binary = "";

    bytes.forEach(function (byte) {
      binary += String.fromCharCode(byte);
    });

    return btoa(binary);
  }

  function fetchComposeTemplate(path) {
    return fetch(path, { cache: "no-store" }).then(function (res) {
      if (!res.ok) {
        throw new Error("Failed to load compose template " + path + " (HTTP " + res.status + ").");
      }
      return res.text();
    });
  }

  function buildDeployPayload(deployCfg, vars, dockerComposeBase64) {
    var payload = {
      server_uuid: deployCfg.serverUuid,
      project_uuid: deployCfg.projectUuid,
      docker_compose_raw: dockerComposeBase64,
      instant_deploy: !!deployCfg.instantDeploy
    };

    if (!payload.server_uuid || !payload.project_uuid) {
      throw new Error("deploy.serverUuid and deploy.projectUuid are required in " + CONFIG_PATH + ".");
    }

    if (deployCfg.environmentUuid) {
      payload.environment_uuid = deployCfg.environmentUuid;
    } else if (deployCfg.environmentName) {
      payload.environment_name = deployCfg.environmentName;
    } else {
      throw new Error("Set deploy.environmentName or deploy.environmentUuid in " + CONFIG_PATH + ".");
    }

    if (deployCfg.destinationUuid) {
      payload.destination_uuid = deployCfg.destinationUuid;
    }

    if (deployCfg.type) {
      payload.type = deployCfg.type;
    }

    if (deployCfg.nameTemplate) {
      payload.name = templateString(deployCfg.nameTemplate, vars);
    }

    if (deployCfg.description) {
      payload.description = templateString(deployCfg.description, vars);
    }

    if (deployCfg.forceDomainOverride) {
      payload.force_domain_override = true;
    }

    if (deployCfg.urls && deployCfg.urls.length > 0) {
      payload.urls = templateDeep(deployCfg.urls, vars);
    }

    return payload;
  }

  function renderDeployForm() {
    if (!deploySection || !deployForm || !deployFieldsNode || !deployStatusNode) {
      return;
    }

    if (!runtime.deploy) {
      deploySection.classList.add("hidden");
      return;
    }

    deploySection.classList.remove("hidden");
    deployFieldsNode.innerHTML = "";

    runtime.deploy.fields.forEach(function (field, index) {
      var wrap = document.createElement("div");
      wrap.className = "tm-field";
      wrap.style.marginBottom = "10px";

      var input = document.createElement("input");
      input.type = field.type || "text";
      input.className = "form-control tm-input";
      input.placeholder = field.placeholder || field.label;
      input.autocomplete = "off";
      input.spellcheck = false;
      input.required = !!field.required;
      input.setAttribute("data-deploy-key", field.key);
      input.id = "deploy-field-" + index;

      wrap.appendChild(input);
      deployFieldsNode.appendChild(wrap);
    });

    setDeployStatus("Fill 3 fields and press Deploy.", false);
  }

  function collectDeployInputValues() {
    var values = {};

    runtime.deploy.fields.forEach(function (field, index) {
      var input = document.querySelector("#deploy-field-" + index);
      var value = input ? String(input.value || "").trim() : "";

      if (field.required && !value) {
        throw new Error(field.label + " is required.");
      }

      values[field.key] = value;
    });

    return values;
  }

  function resolveGatewayToken(vars, userValues) {
    if (vars.OPENCLAW_GATEWAY_TOKEN) {
      return String(vars.OPENCLAW_GATEWAY_TOKEN);
    }
    if (vars.SERVICE_PASSWORD_64_GATEWAYTOKEN) {
      return String(vars.SERVICE_PASSWORD_64_GATEWAYTOKEN);
    }
    if (userValues.SERVICE_PASSWORD_OPENCLAW) {
      return String(userValues.SERVICE_PASSWORD_OPENCLAW);
    }
    return "";
  }

  function resolveBrowserUrl(deployCfg, vars) {
    var urls = templateDeep(deployCfg.urls || [], vars);
    var browser = urls.find(function (entry) {
      return entry && typeof entry === "object" && String(entry.name || "").toLowerCase() === "browser";
    });

    if (browser && browser.url) {
      return String(browser.url);
    }

    if (vars.CLIENT_SLUG) {
      return "http://browser-" + String(vars.CLIENT_SLUG) + ".whatsynaptic.com";
    }

    return "";
  }

  function renderDeploySuccess(createdId, healthyStatus, gatewayToken, browserUrl) {
    if (!deployStatusNode) {
      return;
    }

    var lines = [];
    lines.push("<b>Service is healthy.</b>");
    lines.push("Service UUID: <code>" + escapeHtml(createdId) + "</code>");
    lines.push("Status: <code>" + escapeHtml(healthyStatus || "running:healthy") + "</code>");
    lines.push("Gateway token: <code>" + escapeHtml(gatewayToken || "") + "</code>");

    if (browserUrl) {
      var safeUrl = escapeHtml(browserUrl);
      lines.push('Browser URL: <a href=\"' + safeUrl + '\" target=\"_blank\" rel=\"noopener\">' + safeUrl + "</a>");
    } else {
      lines.push("Browser URL: <code>n/a</code>");
    }

    deployStatusNode.innerHTML = lines.join("<br>");
    deployStatusNode.style.color = "";
  }

  function onDeploySubmit(event) {
    event.preventDefault();

    if (!runtime.deploy) {
      setDeployStatus("Deploy is not configured.", true);
      return;
    }

    var submitButton = deployForm.querySelector("button[type=submit]");
    if (submitButton) {
      submitButton.disabled = true;
    }

    var deployContext = null;

    Promise.resolve()
      .then(function () {
        var userValues = collectDeployInputValues();
        var vars = buildComposeVariables(runtime.deploy, userValues);

        return fetchComposeTemplate(runtime.deploy.composeTemplatePath)
          .then(function (composeTemplate) {
            var composeResult = resolveComposeTemplate(composeTemplate, vars);

            if (composeResult.missing.length > 0) {
              throw new Error("Missing compose variables: " + composeResult.missing.join(", "));
            }

            var composeBase64 = toBase64Utf8(composeResult.resolved);
            var payload = buildDeployPayload(runtime.deploy, vars, composeBase64);
            deployContext = {
              userValues: userValues,
              vars: vars,
              payload: payload
            };

            setDeployStatus("Deploying service...", false);
            return apiRequest("POST", "/services", payload);
          });
      })
      .then(function (response) {
        var createdId = response.uuid || response.id || "created";
        if (!deployContext) {
          deployContext = {};
        }
        deployContext.createdId = createdId;

        if (!response.uuid) {
          setDeployStatus("Service created but UUID not returned by API.", false);
          return loadServices();
        }

        setDeployStatus("Service created (" + createdId + "). Waiting for healthy status...", false);
        return waitForServiceHealthy(response.uuid)
          .then(function (service) {
            var gatewayToken = resolveGatewayToken(deployContext.vars || {}, deployContext.userValues || {});
            var browserUrl = resolveBrowserUrl(runtime.deploy, deployContext.vars || {});

            renderDeploySuccess(
              response.uuid,
              service.status || "running:healthy",
              gatewayToken,
              browserUrl
            );

            return loadServices();
          });
      })
      .catch(function (error) {
        setDeployStatus(error.message || "Deployment failed.", true);
      })
      .finally(function () {
        if (submitButton) {
          submitButton.disabled = false;
        }
      });
  }

  if (hasServiceUi) {
    queryInput.addEventListener("input", filterRows);

    clearButton.addEventListener("click", function () {
      queryInput.value = "";
      queryInput.focus();
      filterRows();
    });
  }

  if (hasDeployUi) {
    deployForm.addEventListener("submit", onDeploySubmit);
  }

  loadConfig()
    .then(function () {
      renderDeployForm();
      return loadServices();
    })
    .catch(function (error) {
      setLoadStatus(error.message || "Failed to load Coolify config.", true);
      setDeployStatus(error.message || "Deploy configuration failed.", true);
    });
})();
