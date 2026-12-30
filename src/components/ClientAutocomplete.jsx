import {useMemo, useState} from "react";
import {Button, Input} from "./ui/index.js";

const getClientDisplayName = (client) => {
  if (typeof client === "string") return client;
  if (!client || typeof client !== "object") return "";
  return client.name || client.client || client.displayName || "";
};

const normalizeClientSearch = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const getClientSearchText = (client) => {
  if (typeof client === "string") return normalizeClientSearch(client);
  if (!client || typeof client !== "object") return "";

  return normalizeClientSearch([
    client.name,
    client.client,
    client.displayName,
    client.phone,
    client.smsName,
  ].filter(Boolean).join(" "));
};

function ClientAutocomplete({
  clients,
  distinguishClients = false,
  disabled = false,
  id,
  name = "client",
  placeholder = "Начните вводить имя",
  required = false,
  value,
  defaultValue,
  onChange,
}) {
  const [inputValue, setInputValue] = useState(getClientDisplayName(value ?? defaultValue));
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const isControlled = value !== undefined;
  const displayValue = isControlled ? getClientDisplayName(value) : inputValue;

  const clientOptions = useMemo(() => {
    const optionsByName = new Map();
    clients.forEach((client) => {
      const name = getClientDisplayName(client);
      const key = distinguishClients && client?.id != null ? String(client.id) : name;
      if (!name || optionsByName.has(key)) return;
      optionsByName.set(key, {
        name, key, clientId:distinguishClients ? client?.id : undefined,
        phone:distinguishClients ? client?.phone : undefined,
        searchText: getClientSearchText(client),
      });
    });
    return [...optionsByName.values()];
  }, [clients,distinguishClients]);

  const visibleClients = useMemo(() => {
    const query = normalizeClientSearch(displayValue);

    if (!query) {
      return clientOptions.slice(0, 8);
    }

    return clientOptions
      .filter((client) => client.searchText.includes(query))
      .slice(0, 8);
  }, [clientOptions, displayValue]);

  const emitChange = (nextValue,clientId) => {
    onChange?.({
      target: {
        name,
        value: nextValue,
        clientId,
      },
      currentTarget: {
        name,
        value: nextValue,
        clientId,
      },
    });
  };

  const handleInputChange = (event) => {
    const nextValue = event.target.value;

    if (!isControlled) {
      setInputValue(nextValue);
    }

    setIsOpen(true);
    setActiveIndex(-1);
    onChange?.(event);
  };

  const selectClient = (client) => {
    if (!isControlled) {
      setInputValue(client.name);
    }

    emitChange(client.name,client.clientId);
    setIsOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (event) => {
    if (!isOpen && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      setIsOpen(true);
      return;
    }

    if (!isOpen || visibleClients.length === 0) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % visibleClients.length);
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) =>
        current <= 0 ? visibleClients.length - 1 : current - 1,
      );
    }

    if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      selectClient(visibleClients[activeIndex]);
    }

    if (event.key === "Escape") {
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  return (
    <div className="client-autocomplete relative w-full">
      <Input
        aria-autocomplete="list"
        aria-controls={id}
        aria-expanded={isOpen && visibleClients.length > 0}
        autoComplete="off"
        disabled={disabled}
        name={name}
        onBlur={() => window.setTimeout(() => setIsOpen(false), 120)}
        onChange={handleInputChange}
        onFocus={() => setIsOpen(true)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        required={required}
        role="combobox"
        value={displayValue}
      />
      {isOpen && visibleClients.length > 0 && !disabled && (
        <div
          className="client-autocomplete-listbox"
          id={id}
          role="listbox">
          {visibleClients.map((client, index) => (
            <Button
              aria-selected={index === activeIndex}
              className={`client-autocomplete-option ${
                index === activeIndex
                  ? "is-active"
                  : ""
              }`}
              fullWidth
              key={client.key}
              size="sm"
              variant="ghost"
              onMouseDown={(event) => {
                event.preventDefault();
                selectClient(client);
              }}
              type="button">
              {client.name}{distinguishClients && client.clientId != null ? ` · ${client.phone ? client.phone+" · " : ""}№${client.clientId}` : ""}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export default ClientAutocomplete;
