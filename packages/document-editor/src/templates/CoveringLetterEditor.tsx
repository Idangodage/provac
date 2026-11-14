"use client";

// Import from document-editor package
import {
  Grid,
  Rulers,
  useRulerGutters,
  AlignmentGuides,
  HeaderFooterArea,
  RichTextEditor,
  SignaturePad,
  Calculator,
  PropertyPanel,
  useEditorStore,
  useAutoSave,
  useSnap,
  useKeyboardShortcuts,
  exportToPDF,
  exportToJSON,
  importFromJSON,
  PAGE_LAYOUTS,
  defaultTextStyle,
} from "@provacx/document-editor";
import type {
  EditorElement,
  TextElement,
  AlignmentGuide,
  ToolType,
  QuotationFormData,
  PageConfig,
  BOQCategory,
} from "@provacx/document-editor";
import {
  Download,
  Upload,
  Save,
  FileText,
  Layout,
  Type,
  Image,
  Square,
  Circle,
  Minus,
  PenTool,
  MousePointer,
  ZoomIn,
  ZoomOut,
  Grid as GridIcon,
  Eye,
  EyeOff,
  Lock,
  Layers,
  Undo,
  Redo,
  Calculator as CalcIcon,
  FileJson,
  Printer,
} from "lucide-react";
import React, { useState, useRef, useLayoutEffect } from "react";

function sanitizeRichTextHtml(html: string): string {
  if (typeof window === "undefined") {
    return html;
  }

  const doc = new DOMParser().parseFromString(html, "text/html");

  doc
    .querySelectorAll("script,iframe,object,embed,link,meta,style")
    .forEach((node) => node.remove());

  doc.querySelectorAll("*").forEach((node) => {
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();

      if (name.startsWith("on")) {
        node.removeAttribute(attr.name);
        continue;
      }

      if (
        (name === "src" || name === "href" || name === "xlink:href") &&
        /^javascript:/i.test(value)
      ) {
        node.removeAttribute(attr.name);
      }
    }
  });

  return doc.body.innerHTML;
}

/**
 * HVAC Covering Letter Editor
 * Full-featured document editor for creating quotation covering letters.
 */
export interface CoveringLetterEditorProps {
  storageKey?: string;
  initialFormData?: Partial<QuotationFormData>;
  initialBOQData?: BOQCategory[];
  companyDetails?: string;
  readOnly?: boolean;
}

export const CoveringLetterEditor: React.FC<CoveringLetterEditorProps> = ({
  storageKey,
  initialFormData: documentForm,
  initialBOQData: documentBOQ,
  companyDetails,
  readOnly = false,
}) => {
  // Zustand store
  const {
    elements,
    selectedElement,
    selectedTool,
    zoom,
    showGrid,
    showRulers,
    snapToGrid,
    snapToElements,
    pageConfig,
    headerConfig,
    footerConfig,
    isEditing,
    editingElementId,
    isDragging,
    formData,
    boqData,
    activeTab,
    isDirty,
    lastSaved,
    // Actions
    addElement,
    updateElement,
    deleteElement,
    duplicateElement,
    selectElement,
    setElements,
    moveElement,
    reorderElement,
    setSelectedTool,
    zoomIn,
    zoomOut,
    toggleGrid,
    toggleRulers,
    setPageConfig,
    toggleHeader,
    toggleFooter,
    startEditing,
    stopEditing,
    setDragging,
    undo,
    redo,
    canUndo,
    canRedo,
    setFormData,
    setBOQData,
    generateFromForm,
    setActiveTab,
    loadFromLocalStorage,
    pushHistory,
  } = useEditorStore();

  // Local state
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);
  const [showSignaturePad, setShowSignaturePad] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [signatureTargetElement, setSignatureTargetElement] = useState<
    string | null
  >(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportingPDF, setExportingPDF] = useState(false);
  const initialDocument = useRef({ documentForm, documentBOQ, companyDetails });
  initialDocument.current = { documentForm, documentBOQ, companyDetails };

  const canvasRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Hooks
  const { save: manualSave } = useAutoSave({
    interval: 15,
    enabled: !readOnly,
    onSave: () => setSaveError(null),
    onError: (error) => setSaveError(error.message),
  });

  const { calculateSnapPosition } = useSnap({
    snapToGrid,
    snapToElements,
    zoom,
    showGrid,
  });

  useKeyboardShortcuts({ enabled: !readOnly, onSave: manualSave });

  // Calculate ruler gutters
  const {
    gutterTop,
    gutterLeft,
    gutterRight,
    gutterBottom,
    basePaddingTop,
    basePaddingLeft,
    basePaddingRight,
    basePaddingBottom,
  } = useRulerGutters(pageConfig.width, pageConfig.height, zoom, showRulers);

  // Initialize default elements
  useLayoutEffect(() => {
    if (storageKey) {
      useEditorStore
        .getState()
        .openDocument(
          storageKey,
          initialDocument.current.documentForm,
          initialDocument.current.documentBOQ,
        );
      if (useEditorStore.getState().elements.length === 0)
        initializeDefaultElements();
    } else if (elements.length === 0) {
      const loaded = loadFromLocalStorage();
      if (!loaded || useEditorStore.getState().elements.length === 0) {
        initializeDefaultElements();
      }
    }
    if (readOnly) useEditorStore.getState().setActiveTab("preview");
    else if (window.matchMedia("(max-width: 767px)").matches) useEditorStore.getState().setActiveTab("form");
  }, [storageKey]);

  useLayoutEffect(() => {
    if (readOnly) useEditorStore.getState().setActiveTab("preview");
  }, [readOnly]);

  // Initialize default covering letter template
  const initializeDefaultElements = () => {
    const currentForm = useEditorStore.getState().formData;
    const defaultElements: EditorElement[] = [
      {
        id: "header-logo",
        type: "image",
        x: 50,
        y: 30,
        width: 150,
        height: 60,
        src: null,
        placeholder: "Company Logo",
        objectFit: "contain",
        locked: false,
        visible: true,
        zIndex: 1,
      },
      {
        id: "header-company",
        type: "text",
        x: 220,
        y: 35,
        width: 350,
        height: 50,
        content: initialDocument.current.companyDetails || "Your company",
        textStyle: { ...defaultTextStyle, fontSize: 12, color: "#333333" },
        locked: false,
        visible: true,
        zIndex: 2,
      },
      {
        id: "title",
        type: "text",
        x: 50,
        y: 140,
        width: 716,
        height: 40,
        content: "QUOTATION FOR HVAC SYSTEM",
        textStyle: {
          ...defaultTextStyle,
          fontSize: 20,
          color: "#003366",
          bold: true,
          align: "center",
        },
        locked: false,
        visible: true,
        zIndex: 3,
      },
      {
        id: "date-ref",
        type: "text",
        x: 50,
        y: 190,
        width: 300,
        height: 60,
        content: `Date: ${currentForm.quotationDate}\nQuotation No: ${currentForm.quotationNumber}\nValidity: ${currentForm.validityDays} days`,
        textStyle: { ...defaultTextStyle, fontSize: 11, color: "#333333" },
        locked: false,
        visible: true,
        zIndex: 4,
      },
      {
        id: "customer-details",
        type: "text",
        x: 50,
        y: 270,
        width: 350,
        height: 100,
        content: `To:\n${currentForm.customerName || "Client name"}\n${currentForm.customerAddress}\n${currentForm.contactPerson ? `Attention: ${currentForm.contactPerson}` : ""}`,
        textStyle: { ...defaultTextStyle, fontSize: 11, color: "#333333" },
        locked: false,
        visible: true,
        zIndex: 5,
      },
      {
        id: "project-details",
        type: "text",
        x: 450,
        y: 270,
        width: 316,
        height: 100,
        content: `Project: ${currentForm.projectName || "Project name"}\nLocation: ${currentForm.projectLocation || "To be confirmed"}${currentForm.projectArea ? `\nArea: ${currentForm.projectArea}` : ""}`,
        textStyle: { ...defaultTextStyle, fontSize: 11, color: "#333333" },
        locked: false,
        visible: true,
        zIndex: 6,
      },
      {
        id: "introduction",
        type: "text",
        x: 50,
        y: 390,
        width: 716,
        height: 80,
        content:
          "Dear Client,\n\nThank you for the opportunity to quote for your project. Please review the proposed HVAC scope, quantities and commercial terms below. Contact us if you would like to discuss any part of this quotation.",
        textStyle: {
          ...defaultTextStyle,
          fontSize: 11,
          color: "#333333",
          align: "justify",
        },
        locked: false,
        visible: true,
        zIndex: 7,
      },
      {
        id: "boq-table",
        type: "table",
        x: 50,
        y: 490,
        width: 716,
        height: 300,
        data: "boq",
        locked: false,
        visible: true,
        zIndex: 8,
      },
      {
        id: "terms-title",
        type: "text",
        x: 50,
        y: 810,
        width: 716,
        height: 25,
        content: "TERMS & CONDITIONS",
        textStyle: {
          ...defaultTextStyle,
          fontSize: 13,
          color: "#003366",
          bold: true,
          underline: true,
        },
        locked: false,
        visible: true,
        zIndex: 9,
      },
      {
        id: "terms-content",
        type: "text",
        x: 50,
        y: 845,
        width: 716,
        height: 120,
        content: `Delivery: ${currentForm.deliveryPeriod || "To be agreed"}\nWarranty: ${currentForm.warrantyTerms || "To be agreed"}\nPayment: ${currentForm.paymentTerms || "To be agreed"}\nCurrency: ${currentForm.currency}\nValidity: ${currentForm.validityDays} days`,
        textStyle: { ...defaultTextStyle, fontSize: 10, color: "#333333" },
        locked: false,
        visible: true,
        zIndex: 10,
      },
      {
        id: "signature",
        type: "signature",
        x: 450,
        y: 980,
        width: 316,
        height: 60,
        signatureData: null,
        placeholder: "Click to add signature",
        locked: false,
        visible: true,
        zIndex: 11,
      },
    ];
    setElements(defaultElements);
    pushHistory();
  };

  const pageLayoutId =
    PAGE_LAYOUTS.find(
      (layout) =>
        layout.width === pageConfig.width &&
        layout.height === pageConfig.height,
    )?.id ?? "custom";

  const handleLayoutChange = (layoutId: string) => {
    const layout = PAGE_LAYOUTS.find((item) => item.id === layoutId);
    if (!layout) return;
    setPageConfig({
      width: layout.width,
      height: layout.height,
      orientation: layout.orientation,
    });
  };

  // Handle canvas mouse events
  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canvasRef.current) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / (zoom / 100);
    const y = (e.clientY - rect.top) / (zoom / 100);

    if (selectedTool === "select") {
      const clickedElement = [...elements].reverse().find((el) => {
        if (!el.visible || el.locked) return false;
        return (
          x >= el.x &&
          x <= el.x + el.width &&
          y >= el.y &&
          y <= el.y + el.height
        );
      });

      if (clickedElement) {
        selectElement(clickedElement.id);
        setDragging(true);
        setDragOffset({ x: x - clickedElement.x, y: y - clickedElement.y });
      } else {
        selectElement(null);
      }
    } else {
      addNewElement(selectedTool, x, y);
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging || !selectedElement || !canvasRef.current) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const targetX = (e.clientX - rect.left) / (zoom / 100) - dragOffset.x;
    const targetY = (e.clientY - rect.top) / (zoom / 100) - dragOffset.y;

    const movingElement = elements.find(
      (el: EditorElement) => el.id === selectedElement,
    );
    if (!movingElement) return;

    const { x, y, guides } = calculateSnapPosition(
      movingElement,
      targetX,
      targetY,
      elements,
    );
    setAlignmentGuides(guides);
    moveElement(selectedElement, x, y);
  };

  const handleCanvasMouseUp = () => {
    if (isDragging) {
      setDragging(false);
      setAlignmentGuides([]);
      pushHistory();
    }
  };

  // Add new element
  const addNewElement = (tool: ToolType, x: number, y: number) => {
    let newElement: EditorElement;
    const id = `element-${Date.now()}`;
    const zIndex = elements.length + 1;

    switch (tool) {
      case "text":
        newElement = {
          id,
          type: "text",
          x,
          y,
          width: 200,
          height: 40,
          content: "New Text",
          textStyle: { ...defaultTextStyle },
          locked: false,
          visible: true,
          zIndex,
        };
        break;
      case "rectangle":
        newElement = {
          id,
          type: "rectangle",
          x,
          y,
          width: 150,
          height: 100,
          fillColor: "#ffffff",
          strokeColor: "#000000",
          strokeWidth: 2,
          locked: false,
          visible: true,
          zIndex,
        };
        break;
      case "circle":
        newElement = {
          id,
          type: "circle",
          x,
          y,
          width: 100,
          height: 100,
          radius: 50,
          fillColor: "#ffffff",
          strokeColor: "#000000",
          strokeWidth: 2,
          locked: false,
          visible: true,
          zIndex,
        };
        break;
      case "line":
        newElement = {
          id,
          type: "line",
          x,
          y,
          width: 100,
          height: 2,
          x2: x + 100,
          y2: y,
          strokeColor: "#000000",
          strokeWidth: 2,
          lineStyle: "solid",
          arrowStart: false,
          arrowEnd: false,
          locked: false,
          visible: true,
          zIndex,
        };
        break;
      case "image":
        newElement = {
          id,
          type: "image",
          x,
          y,
          width: 200,
          height: 150,
          src: null,
          placeholder: "Upload Image",
          objectFit: "contain",
          locked: false,
          visible: true,
          zIndex,
        };
        break;
      case "signature":
        newElement = {
          id,
          type: "signature",
          x,
          y,
          width: 200,
          height: 80,
          signatureData: null,
          placeholder: "Click to sign",
          locked: false,
          visible: true,
          zIndex,
        };
        break;
      default:
        return;
    }

    addElement(newElement);
    setSelectedTool("select");
  };

  // Handle element double click for editing
  const handleElementDoubleClick = (elementId: string) => {
    const element = elements.find((el: EditorElement) => el.id === elementId);
    if (!element) return;

    if (element.type === "text") {
      startEditing(elementId);
    } else if (element.type === "signature") {
      setSignatureTargetElement(elementId);
      setShowSignaturePad(true);
    }
  };

  // Handle signature save
  const handleSignatureSave = (signatureData: string, signedBy?: string) => {
    if (signatureTargetElement) {
      updateElement(signatureTargetElement, {
        signatureData,
        signedBy,
        signedAt: new Date().toISOString(),
      } as any);
    }
    setShowSignaturePad(false);
    setSignatureTargetElement(null);
    pushHistory();
  };

  // Handle calculator insert
  const handleCalculatorInsert = (value: string) => {
    if (selectedElement) {
      const element = elements.find(
        (el: EditorElement) => el.id === selectedElement,
      );
      if (element?.type === "text") {
        updateElement(selectedElement, {
          content: (element as TextElement).content + value,
        } as Partial<TextElement>);
      }
    }
    setShowCalculator(false);
  };

  // Handle export
  const handleExportPDF = async () => {
    if (exportingPDF) return;
    setExportingPDF(true);
    setExportError(null);
    try { await exportToPDF({
      elements,
      pageConfig,
      formData,
      boqData,
      filename: `quotation-${formData.quotationNumber}.pdf`,
      quality: "high",
    }); } catch (error) {
      setExportError(error instanceof Error ? error.message : "The document couldn’t be exported. Please try again.");
    } finally { setExportingPDF(false); }
  };

  const handleExportJSON = () => {
    const json = exportToJSON({ elements, pageConfig, formData, boqData });
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `quotation-${formData.quotationNumber}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const json = event.target?.result as string;
      const data = importFromJSON(json);
      if (data) {
        setElements(data.elements);
        setFormData(data.formData);
        setBOQData(data.boqData);
        setPageConfig(data.pageConfig);
        pushHistory();
      }
    };
    reader.readAsText(file);
  };

  // Render element on canvas
  const renderElement = (element: EditorElement): React.ReactNode => {
    const isSelected = selectedElement === element.id;
    const isCurrentlyEditing = isEditing && editingElementId === element.id;

    const baseStyle: React.CSSProperties = {
      position: "absolute",
      left: element.x,
      top: element.y,
      cursor:
        selectedTool === "select"
          ? element.locked
            ? "not-allowed"
            : "move"
          : "crosshair",
      border: isSelected ? "2px dashed #0066cc" : "none",
      zIndex: element.zIndex,
      display: element.visible ? "block" : "none",
      opacity: element.advancedStyle?.opacity
        ? element.advancedStyle.opacity / 100
        : 1,
      transform: element.advancedStyle?.transform?.rotation
        ? `rotate(${element.advancedStyle.transform.rotation}deg)`
        : undefined,
      boxShadow: element.advancedStyle?.boxShadow
        ? `${element.advancedStyle.boxShadow.x}px ${element.advancedStyle.boxShadow.y}px ${element.advancedStyle.boxShadow.blur}px ${element.advancedStyle.boxShadow.spread}px ${element.advancedStyle.boxShadow.color}`
        : undefined,
      borderRadius: element.advancedStyle?.border?.radius
        ? `${element.advancedStyle.border.radius}px`
        : undefined,
    };

    switch (element.type) {
      case "text": {
        const textEl = element as TextElement;
        const style = textEl.textStyle || defaultTextStyle;
        const safeRichContent = textEl.richContent
          ? sanitizeRichTextHtml(textEl.richContent)
          : null;

        if (isCurrentlyEditing) {
          return (
            <div
              key={element.id}
              style={{
                ...baseStyle,
                width: textEl.width,
                minHeight: textEl.height,
              }}
            >
              <RichTextEditor
                content={textEl.richContent || textEl.content}
                onChange={(html: string, text: string) => {
                  updateElement(element.id, {
                    content: text,
                    richContent: sanitizeRichTextHtml(html),
                  } as Partial<TextElement>);
                }}
                onBlur={() => {
                  stopEditing();
                  pushHistory();
                }}
                style={{ width: "100%", minHeight: textEl.height }}
              />
            </div>
          );
        }

        return (
          <div
            key={element.id}
            style={{
              ...baseStyle,
              width: textEl.width,
              height: textEl.height,
              fontSize: style.fontSize,
              fontFamily: style.fontFamily,
              color: style.color,
              backgroundColor:
                style.backgroundColor !== "transparent"
                  ? style.backgroundColor
                  : undefined,
              fontWeight: style.bold ? "bold" : "normal",
              fontStyle: style.italic ? "italic" : "normal",
              textDecoration: style.underline
                ? "underline"
                : style.strikethrough
                  ? "line-through"
                  : "none",
              textAlign: style.align as any,
              lineHeight: style.lineHeight,
              letterSpacing: `${style.letterSpacing}px`,
              whiteSpace: "pre-wrap",
              padding: "5px",
              pointerEvents: element.locked ? "none" : "auto",
              overflow: "hidden",
            }}
            onClick={() => selectElement(element.id)}
            onDoubleClick={() => handleElementDoubleClick(element.id)}
            dangerouslySetInnerHTML={
              safeRichContent ? { __html: safeRichContent } : undefined
            }
          >
            {!safeRichContent && textEl.content}
          </div>
        );
      }

      case "table":
        return (
          <div
            key={element.id}
            style={{
              ...baseStyle,
              width: element.width,
              pointerEvents: element.locked ? "none" : "auto",
            }}
            onClick={() => selectElement(element.id)}
          >
            {renderBOQTable()}
          </div>
        );

      case "rectangle":
        return (
          <div
            key={element.id}
            style={{
              ...baseStyle,
              width: element.width,
              height: element.height,
              backgroundColor: element.fillColor,
              border: `${element.strokeWidth}px solid ${element.strokeColor}`,
              pointerEvents: element.locked ? "none" : "auto",
            }}
            onClick={() => selectElement(element.id)}
          />
        );

      case "circle":
        return (
          <div
            key={element.id}
            style={{
              ...baseStyle,
              width: element.radius * 2,
              height: element.radius * 2,
              borderRadius: "50%",
              backgroundColor: element.fillColor,
              border: `${element.strokeWidth}px solid ${element.strokeColor}`,
              pointerEvents: element.locked ? "none" : "auto",
            }}
            onClick={() => selectElement(element.id)}
          />
        );

      case "line": {
        const length = Math.sqrt(
          Math.pow(element.x2 - element.x, 2) +
            Math.pow(element.y2 - element.y, 2),
        );
        const angle =
          (Math.atan2(element.y2 - element.y, element.x2 - element.x) * 180) /
          Math.PI;
        return (
          <div
            key={element.id}
            style={{
              ...baseStyle,
              width: length,
              height: element.strokeWidth,
              backgroundColor: element.strokeColor,
              transform: `rotate(${angle}deg)`,
              transformOrigin: "0 0",
              pointerEvents: element.locked ? "none" : "auto",
            }}
            onClick={() => selectElement(element.id)}
          />
        );
      }

      case "image":
        return (
          <div
            key={element.id}
            style={{
              ...baseStyle,
              width: element.width,
              height: element.height,
              border: element.src ? "none" : "1px dashed #ccc",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: element.src ? "transparent" : "#f5f5f5",
              pointerEvents: element.locked ? "none" : "auto",
            }}
            onClick={() => selectElement(element.id)}
          >
            {element.src ? (
              <img
                src={element.src}
                alt=""
                style={{
                  maxWidth: "100%",
                  maxHeight: "100%",
                  objectFit: element.objectFit,
                }}
              />
            ) : (
              <span
                style={{ color: "#999", fontSize: 12, textAlign: "center" }}
              >
                <Image size={24} style={{ marginBottom: 4 }} />
                <br />
                {element.placeholder}
              </span>
            )}
          </div>
        );

      case "signature":
        return (
          <div
            key={element.id}
            style={{
              ...baseStyle,
              width: element.width,
              height: element.height,
              border: "1px dashed #0066cc",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: element.signatureData
                ? "transparent"
                : "#f8f9fa",
              cursor: "pointer",
              pointerEvents: element.locked ? "none" : "auto",
            }}
            onClick={() => {
              selectElement(element.id);
              if (!element.signatureData) {
                handleElementDoubleClick(element.id);
              }
            }}
          >
            {element.signatureData ? (
              <>
                <img
                  src={element.signatureData}
                  alt="Signature"
                  style={{ maxWidth: "100%", maxHeight: "80%" }}
                />
                {element.signedBy && (
                  <span style={{ fontSize: 10, color: "#666" }}>
                    Signed by: {element.signedBy}
                  </span>
                )}
              </>
            ) : (
              <>
                <PenTool size={24} color="#0066cc" />
                <span style={{ color: "#0066cc", fontSize: 11, marginTop: 4 }}>
                  {element.placeholder}
                </span>
              </>
            )}
          </div>
        );

      default:
        return null;
    }
  };

  // Render BOQ Table
  const renderBOQTable = () => (
    <div style={{ fontSize: 9, width: "100%" }}>
      <table
        style={{
          width: "100%",
          borderCollapse: "collapse",
          border: "1px solid #333",
        }}
      >
        <thead>
          <tr style={{ backgroundColor: "#003366", color: "white" }}>
            <th
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "left",
                width: "5%",
              }}
            >
              S.No
            </th>
            <th
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "left",
                width: "35%",
              }}
            >
              Description
            </th>
            <th
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "left",
                width: "15%",
              }}
            >
              Model
            </th>
            <th
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "center",
                width: "8%",
              }}
            >
              Qty
            </th>
            <th
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "right",
                width: "12%",
              }}
            >
              Unit Price
            </th>
            <th
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "right",
                width: "10%",
              }}
            >
              Tax %
            </th>
            <th
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "right",
                width: "15%",
              }}
            >
              Total ({formData.currency})
            </th>
          </tr>
        </thead>
        <tbody>
          {boqData.map((category, catIndex) => (
            <React.Fragment key={category.id}>
              <tr style={{ backgroundColor: "#e6f2ff" }}>
                <td
                  colSpan={7}
                  style={{
                    border: "1px solid #333",
                    padding: "6px",
                    fontWeight: "bold",
                  }}
                >
                  {category.category}
                </td>
              </tr>
              {category.items.map((item, itemIndex) => (
                <tr
                  key={item.id}
                  style={{
                    backgroundColor:
                      itemIndex % 2 === 0 ? "#ffffff" : "#f9f9f9",
                  }}
                >
                  <td
                    style={{
                      border: "1px solid #333",
                      padding: "6px",
                      textAlign: "center",
                    }}
                  >
                    {catIndex + 1}.{itemIndex + 1}
                  </td>
                  <td style={{ border: "1px solid #333", padding: "6px" }}>
                    {item.description}
                  </td>
                  <td style={{ border: "1px solid #333", padding: "6px" }}>
                    {item.model}
                  </td>
                  <td
                    style={{
                      border: "1px solid #333",
                      padding: "6px",
                      textAlign: "center",
                    }}
                  >
                    {item.quantity}
                  </td>
                  <td
                    style={{
                      border: "1px solid #333",
                      padding: "6px",
                      textAlign: "right",
                    }}
                  >
                    {item.unitPrice.toFixed(2)}
                  </td>
                  <td
                    style={{
                      border: "1px solid #333",
                      padding: "6px",
                      textAlign: "right",
                    }}
                  >
                    {item.tax}%
                  </td>
                  <td
                    style={{
                      border: "1px solid #333",
                      padding: "6px",
                      textAlign: "right",
                    }}
                  >
                    {item.total.toFixed(2)}
                  </td>
                </tr>
              ))}
            </React.Fragment>
          ))}
          <tr style={{ backgroundColor: "#f0f0f0", fontWeight: "bold" }}>
            <td
              colSpan={6}
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "right",
              }}
            >
              Subtotal:
            </td>
            <td
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "right",
              }}
            >
              {formData.subtotal.toFixed(2)}
            </td>
          </tr>
          <tr style={{ backgroundColor: "#f0f0f0" }}>
            <td
              colSpan={6}
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "right",
              }}
            >
              Tax ({formData.taxRate}%):
            </td>
            <td
              style={{
                border: "1px solid #333",
                padding: "6px",
                textAlign: "right",
              }}
            >
              {formData.taxAmount.toFixed(2)}
            </td>
          </tr>
          <tr
            style={{
              backgroundColor: "#003366",
              color: "white",
              fontWeight: "bold",
            }}
          >
            <td
              colSpan={6}
              style={{
                border: "1px solid #333",
                padding: "8px",
                textAlign: "right",
                fontSize: 11,
              }}
            >
              TOTAL AMOUNT:
            </td>
            <td
              style={{
                border: "1px solid #333",
                padding: "8px",
                textAlign: "right",
                fontSize: 11,
              }}
            >
              {formData.totalAmount.toFixed(2)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  return (
    <div
      className="covering-letter-editor"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        fontFamily: "inherit",
        backgroundColor: "#f5f7f8",
      }}
    >
      {/* Top Navigation */}
      <div
        style={{
          backgroundColor: "#ffffff",
          color: "#334155",
          padding: "12px 16px",
          display: "flex",
          flexWrap: "wrap",
          gap: 12,
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid #e2e8f0",
        }}
      >
        <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
          Document workspace
        </h2>
        <div aria-label="Document view" style={{ display: "flex", gap: "4px" }}>
          {(readOnly ? ["preview"] : ["form", "editor", "preview"]).map(
            (tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={activeTab === tab}
                onClick={() => setActiveTab(tab as any)}
                style={{
                  padding: "8px 12px",
                  backgroundColor:
                    activeTab === tab ? "#f0fdfa" : "transparent",
                  color: activeTab === tab ? "#0f766e" : "#64748b",
                  border: "1px solid transparent",
                  borderRadius: "8px",
                  cursor: "pointer",
                  fontSize: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                {tab === "form" && <FileText size={14} />}
                {tab === "editor" && <Layout size={14} />}
                {tab === "preview" && <Eye size={14} />}
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ),
          )}
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            fontSize: 11,
          }}
        >
          <span role="status">
            {isDirty
              ? "Unsaved changes"
              : lastSaved
                ? `Saved locally · ${new Date(lastSaved).toLocaleTimeString()}`
                : "Browser draft"}
          </span>
        </div>
      </div>
      {(saveError || exportError) && (
        <div
          role="alert"
          className="border-b border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700"
        >
          {saveError || exportError}
        </div>
      )}

      {/* Main Content */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        {/* Form Tab */}
        {activeTab === "form" && (
          <FormTab
            formData={formData}
            setFormData={setFormData}
            generateFromForm={generateFromForm}
          />
        )}

        {/* Editor Tab */}
        {activeTab === "editor" && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
            {/* Toolbar */}
            <EditorToolbar
              canUndo={canUndo}
              canRedo={canRedo}
              undo={undo}
              redo={redo}
              selectedTool={selectedTool}
              setSelectedTool={setSelectedTool}
              showCalculator={showCalculator}
              setShowCalculator={setShowCalculator}
              showGrid={showGrid}
              toggleGrid={toggleGrid}
              showRulers={showRulers}
              toggleRulers={toggleRulers}
              zoom={zoom}
              zoomIn={zoomIn}
              zoomOut={zoomOut}
              pageLayoutId={pageLayoutId}
              handleLayoutChange={handleLayoutChange}
              headerConfig={headerConfig}
              footerConfig={footerConfig}
              toggleHeader={toggleHeader}
              toggleFooter={toggleFooter}
              manualSave={manualSave}
              handleExportJSON={handleExportJSON}
              handleExportPDF={handleExportPDF}
              exportingPDF={exportingPDF}
              fileInputRef={fileInputRef}
              handleImportJSON={handleImportJSON}
            />

            {/* Editor Area */}
            <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
              {/* Canvas */}
              <div
                style={{
                  flex: 1,
                  position: "relative",
                  backgroundColor: "#e0e0e0",
                  overflow: "hidden",
                }}
              >
                <div
                  ref={scrollRef}
                  style={{
                    position: "absolute",
                    top: gutterTop,
                    left: gutterLeft,
                    right: gutterRight,
                    bottom: gutterBottom,
                    overflow: "auto",
                  }}
                >
                  <div
                    style={{
                      paddingTop: basePaddingTop,
                      paddingRight: basePaddingRight,
                      paddingBottom: basePaddingBottom,
                      paddingLeft: basePaddingLeft,
                      display: "flex",
                      justifyContent: "center",
                    }}
                  >
                    <div
                      ref={canvasRef}
                      onMouseDown={handleCanvasMouseDown}
                      onMouseMove={handleCanvasMouseMove}
                      onMouseUp={handleCanvasMouseUp}
                      onMouseLeave={handleCanvasMouseUp}
                      style={{
                        width: pageConfig.width,
                        height: pageConfig.height,
                        backgroundColor: "white",
                        boxShadow: "0 0 20px rgba(0,0,0,0.3)",
                        position: "relative",
                        transform: `scale(${zoom / 100})`,
                        transformOrigin: "top left",
                        cursor:
                          selectedTool === "select" ? "default" : "crosshair",
                      }}
                    >
                      {/* Grid */}
                      {showGrid && (
                        <Grid
                          pageWidth={pageConfig.width}
                          pageHeight={pageConfig.height}
                          zoom={zoom}
                        />
                      )}

                      {/* Header/Footer Areas */}
                      <HeaderFooterArea
                        type="header"
                        enabled={headerConfig.enabled}
                        height={headerConfig.height}
                      />
                      <HeaderFooterArea
                        type="footer"
                        enabled={footerConfig.enabled}
                        height={footerConfig.height}
                      />

                      {/* Alignment Guides */}
                      <AlignmentGuides guides={alignmentGuides} zoom={zoom} />

                      {/* Elements */}
                      {elements.map(renderElement)}
                    </div>
                  </div>

                  {/* Calculator Widget */}
                  {showCalculator && (
                    <Calculator
                      onInsert={handleCalculatorInsert}
                      onClose={() => setShowCalculator(false)}
                    />
                  )}
                </div>

                {/* Rulers */}
                <Rulers
                  pageWidth={pageConfig.width}
                  pageHeight={pageConfig.height}
                  zoom={zoom}
                  scrollRef={scrollRef as React.RefObject<HTMLDivElement>}
                  canvasRef={canvasRef as React.RefObject<HTMLDivElement>}
                  showRulers={showRulers}
                />
              </div>

              {/* Right Sidebar */}
              <div className="document-properties hidden min-h-0 shrink-0 lg:flex"><RightSidebar
                elements={elements}
                selectedElement={selectedElement}
                selectElement={selectElement}
                updateElement={updateElement}
                deleteElement={deleteElement}
                duplicateElement={duplicateElement}
                reorderElement={reorderElement}
              /></div>
            </div>
          </div>
        )}

        {/* Preview Tab */}
        {activeTab === "preview" && (
          <PreviewTab
            pageConfig={pageConfig}
            elements={elements}
            renderElement={renderElement}
            handleExportPDF={handleExportPDF}
          />
        )}
      </div>

      {/* Signature Pad Modal */}
      {showSignaturePad && (
        <SignaturePad
          onSave={handleSignatureSave}
          onCancel={() => {
            setShowSignaturePad(false);
            setSignatureTargetElement(null);
          }}
          initialData={
            signatureTargetElement
              ? (elements.find((el) => el.id === signatureTargetElement) as any)
                  ?.signatureData
              : null
          }
        />
      )}
    </div>
  );
};

// Sub-components for organization
type QuotationTextField = {
  [Key in keyof QuotationFormData]: QuotationFormData[Key] extends string
    ? Key
    : never;
}[keyof QuotationFormData];

const FormTab: React.FC<{
  formData: QuotationFormData;
  setFormData: (data: Partial<QuotationFormData>) => void;
  generateFromForm: () => void;
}> = ({ formData, setFormData, generateFromForm }) => {
  const formId = React.useId();
  const boqData = useEditorStore((state) => state.boqData);
  const hasBOQItems = boqData.some((category) => category.items.length > 0);
  const lineItems = boqData.flatMap((category) => category.items);
  const subtotal = hasBOQItems
    ? lineItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
    : formData.subtotal;
  const tax = hasBOQItems
    ? lineItems.reduce(
        (sum, item) => sum + (item.quantity * item.unitPrice * item.tax) / 100,
        0,
      )
    : (subtotal * formData.taxRate) / 100;
  const inputClass = "workspace-input min-w-0";
  const labelClass = "mb-2 block text-xs font-medium text-slate-700";
  const idFor = (field: keyof QuotationFormData) => `${formId}-${field}`;
  const currencies = Array.from(
    new Set(
      [
        formData.currency,
        "USD",
        "EUR",
        "GBP",
        "AED",
        "SAR",
        "LKR",
        "INR",
        "AUD",
        "CAD",
      ].filter(Boolean),
    ),
  );
  const buildingTypes = Array.from(
    new Set(
      [
        formData.buildingType,
        "Commercial Office",
        "Residential Villa",
        "Apartment Building",
        "Retail Shop",
        "Restaurant",
        "Warehouse",
        "Hospital",
        "School",
        "Other",
      ].filter(Boolean),
    ),
  );
  const formatMoney = (amount: number) => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: formData.currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      return `${formData.currency} ${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
  };
  const textField = (
    field: QuotationTextField,
    label: string,
    options: {
      placeholder?: string;
      required?: boolean;
      type?: "text" | "email" | "tel";
      autoComplete?: string;
      maxLength?: number;
    } = {},
  ) => (
    <div key={field} className="min-w-0">
      <label htmlFor={idFor(field)} className={labelClass}>
        {label}
        {options.required && <span className="text-teal-700"> *</span>}
      </label>
      <input
        id={idFor(field)}
        name={field}
        type={options.type ?? "text"}
        value={formData[field]}
        onChange={(event) => setFormData({ [field]: event.target.value })}
        required={options.required}
        maxLength={options.maxLength ?? 200}
        autoComplete={options.autoComplete ?? "off"}
        placeholder={options.placeholder}
        className={inputClass}
      />
    </div>
  );

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-[#f5f7f8] p-4 sm:p-6">
      <form
        className="mx-auto w-full max-w-5xl"
        onSubmit={(event) => {
          event.preventDefault();
          generateFromForm();
        }}
        aria-label="Quotation details"
      >
        <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="workspace-eyebrow mb-2">Document details</p>
            <h3 className="text-xl font-semibold tracking-tight text-slate-950">
              A clear, considered quotation.
            </h3>
            <p className="mt-2 max-w-xl text-xs leading-6 text-slate-500">
              Review the recipient, project and commercial details, then apply
              them to your document.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-[10px] font-medium text-teal-800">
            <FileText size={12} aria-hidden="true" />
            Document draft
          </span>
        </div>

        <section
          className="workspace-panel mb-5 p-5 sm:p-6"
          aria-labelledby={`${formId}-reference-heading`}
        >
          <h4
            id={`${formId}-reference-heading`}
            className="mb-5 text-sm font-semibold text-slate-900"
          >
            Reference &amp; date
          </h4>
          <div className="grid gap-4 sm:grid-cols-3">
            {textField("quotationNumber", "Quotation reference", {
              required: true,
              placeholder: "QT-2026-001",
              maxLength: 100,
            })}
            {textField("quotationDate", "Document date", {
              required: true,
              placeholder: "10 November 2026",
              maxLength: 60,
            })}
            <div>
              <label htmlFor={idFor("validityDays")} className={labelClass}>
                Valid for (days) <span className="text-teal-700">*</span>
              </label>
              <input
                id={idFor("validityDays")}
                name="validityDays"
                type="number"
                required
                min={1}
                max={365}
                step={1}
                value={formData.validityDays}
                onChange={(event) =>
                  setFormData({ validityDays: event.target.valueAsNumber || 0 })
                }
                className={inputClass}
              />
            </div>
          </div>
        </section>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="min-w-0 space-y-5">
            <section
              className="workspace-panel p-5 sm:p-6"
              aria-labelledby={`${formId}-customer-heading`}
            >
              <div className="mb-5">
                <h4
                  id={`${formId}-customer-heading`}
                  className="text-sm font-semibold text-slate-900"
                >
                  Prepared for
                </h4>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  The recipient details shown on this document.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {textField("customerName", "Client / company name", {
                  required: true,
                  autoComplete: "organization",
                  placeholder: "Client organization",
                })}
                {textField("contactPerson", "Contact person", {
                  autoComplete: "name",
                  placeholder: "Optional",
                })}
                <div className="sm:col-span-2">
                  <label
                    htmlFor={idFor("customerAddress")}
                    className={labelClass}
                  >
                    Client address
                  </label>
                  <textarea
                    id={idFor("customerAddress")}
                    name="customerAddress"
                    value={formData.customerAddress}
                    onChange={(event) =>
                      setFormData({ customerAddress: event.target.value })
                    }
                    autoComplete="street-address"
                    rows={2}
                    maxLength={500}
                    placeholder="Postal or office address"
                    className={`${inputClass} resize-y`}
                  />
                </div>
                {textField("contactEmail", "Contact email", {
                  type: "email",
                  autoComplete: "email",
                  placeholder: "name@company.com",
                })}
                {textField("contactPhone", "Contact phone", {
                  type: "tel",
                  autoComplete: "tel",
                  placeholder: "Include country code",
                })}
              </div>
            </section>

            <section
              className="workspace-panel p-5 sm:p-6"
              aria-labelledby={`${formId}-project-heading`}
            >
              <div className="mb-5">
                <h4
                  id={`${formId}-project-heading`}
                  className="text-sm font-semibold text-slate-900"
                >
                  Project context
                </h4>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  Check these details against the scope of your quotation.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {textField("projectName", "Project name", {
                  required: true,
                  placeholder: "Project name",
                })}
                {textField("projectLocation", "Site / location", {
                  placeholder: "Site address or city",
                  maxLength: 500,
                })}
                {textField("projectArea", "Project area", {
                  placeholder: "e.g. 1,200 m²",
                })}
                <div>
                  <label htmlFor={idFor("buildingType")} className={labelClass}>
                    Building type
                  </label>
                  <select
                    id={idFor("buildingType")}
                    name="buildingType"
                    value={formData.buildingType}
                    onChange={(event) =>
                      setFormData({ buildingType: event.target.value })
                    }
                    className={inputClass}
                  >
                    <option value="">Select building type</option>
                    {buildingTypes.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </section>

            <section
              className="workspace-panel p-5 sm:p-6"
              aria-labelledby={`${formId}-terms-heading`}
            >
              <div className="mb-5">
                <h4
                  id={`${formId}-terms-heading`}
                  className="text-sm font-semibold text-slate-900"
                >
                  Commercial terms
                </h4>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  Use terms agreed for this project. Empty terms appear as “To
                  be agreed”.
                </p>
              </div>
              <div className="space-y-4">
                {textField("deliveryPeriod", "Delivery / programme", {
                  placeholder: "e.g. Within 6 weeks of approval",
                  maxLength: 300,
                })}
                {textField("warrantyTerms", "Warranty", {
                  placeholder: "Warranty period and scope",
                  maxLength: 300,
                })}
                <div>
                  <label htmlFor={idFor("paymentTerms")} className={labelClass}>
                    Payment terms
                  </label>
                  <textarea
                    id={idFor("paymentTerms")}
                    name="paymentTerms"
                    value={formData.paymentTerms}
                    onChange={(event) =>
                      setFormData({ paymentTerms: event.target.value })
                    }
                    rows={3}
                    maxLength={500}
                    placeholder="Payment stages, milestones or agreed conditions"
                    className={`${inputClass} resize-y`}
                  />
                </div>
              </div>
            </section>
          </div>

          <aside
            className="workspace-panel min-w-0 overflow-hidden lg:sticky lg:top-0"
            aria-labelledby={`${formId}-commercial-heading`}
          >
            <div className="border-b border-slate-100 px-5 py-4">
              <h4
                id={`${formId}-commercial-heading`}
                className="text-sm font-semibold text-slate-900"
              >
                Quotation value
              </h4>
              <p className="mt-1 text-[11px] leading-5 text-slate-500">
                {hasBOQItems
                  ? `${lineItems.length} document line ${lineItems.length === 1 ? "item" : "items"}`
                  : "Manual quotation amount"}
              </p>
            </div>
            <div className="space-y-4 p-5">
              <div>
                <label htmlFor={idFor("currency")} className={labelClass}>
                  Currency
                </label>
                <select
                  id={idFor("currency")}
                  name="currency"
                  value={formData.currency}
                  onChange={(event) =>
                    setFormData({ currency: event.target.value })
                  }
                  className={inputClass}
                  aria-describedby={`${formId}-currency-hint`}
                >
                  {currencies.map((currency) => (
                    <option key={currency} value={currency}>
                      {currency}
                    </option>
                  ))}
                </select>
                <p
                  id={`${formId}-currency-hint`}
                  className="mt-2 text-[11px] leading-5 text-slate-400"
                >
                  Changing the currency label does not convert rates.
                </p>
              </div>
              <div>
                <label htmlFor={idFor("taxRate")} className={labelClass}>
                  Tax rate (%)
                </label>
                <input
                  id={idFor("taxRate")}
                  name="taxRate"
                  type="number"
                  required
                  min={0}
                  max={100}
                  step={0.01}
                  value={formData.taxRate}
                  onChange={(event) =>
                    setFormData({
                      taxRate: Number.isFinite(event.target.valueAsNumber)
                        ? event.target.valueAsNumber
                        : 0,
                    })
                  }
                  className={inputClass}
                  aria-describedby={`${formId}-tax-hint`}
                />
                <p
                  id={`${formId}-tax-hint`}
                  className="mt-2 text-[11px] leading-5 text-slate-400"
                >
                  {hasBOQItems
                    ? "Changing this rate applies it to all document line items."
                    : "Applied to the manual subtotal below."}
                </p>
              </div>
              <div>
                <label htmlFor={idFor("subtotal")} className={labelClass}>
                  Subtotal ({formData.currency})
                  {hasBOQItems && (
                    <span className="ml-1.5 font-normal text-slate-400">
                      · from BOQ
                    </span>
                  )}
                </label>
                <input
                  id={idFor("subtotal")}
                  name="subtotal"
                  type="number"
                  min={0}
                  step={0.01}
                  required
                  value={subtotal}
                  readOnly={hasBOQItems}
                  onChange={(event) => {
                    if (!hasBOQItems)
                      setFormData({
                        subtotal: Number.isFinite(event.target.valueAsNumber)
                          ? event.target.valueAsNumber
                          : 0,
                      });
                  }}
                  className={`${inputClass} ${hasBOQItems ? "bg-slate-50 text-slate-500" : ""}`}
                  aria-describedby={`${formId}-subtotal-hint`}
                />
                <p
                  id={`${formId}-subtotal-hint`}
                  className="mt-2 text-[11px] leading-5 text-slate-400"
                >
                  {hasBOQItems
                    ? "Calculated from this document’s quantities and unit rates. Edit line items to change it."
                    : "No line items yet. Enter a net quotation amount, or add a BOQ in the editor."}
                </p>
              </div>
            </div>
            <dl className="space-y-3 border-t border-slate-100 bg-slate-50 px-5 py-4 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Subtotal</dt>
                <dd className="text-right font-medium tabular-nums text-slate-700">
                  {formatMoney(subtotal)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Tax</dt>
                <dd className="text-right font-medium tabular-nums text-slate-700">
                  {formatMoney(tax)}
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-t border-slate-200 pt-3">
                <dt className="font-semibold text-slate-900">Total</dt>
                <dd className="text-right text-base font-semibold tabular-nums text-teal-800">
                  {formatMoney(subtotal + tax)}
                </dd>
              </div>
            </dl>
          </aside>
        </div>

        <div className="sticky bottom-0 mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white/95 px-5 py-4 shadow-sm backdrop-blur-sm">
          <p className="text-xs leading-5 text-slate-500">
            Apply your details, then review the page layout.
          </p>
          <button
            type="submit"
            className="workspace-button-primary w-full justify-center sm:w-auto"
          >
            <FileText size={15} aria-hidden="true" />
            Apply details to document
          </button>
        </div>
      </form>
    </div>
  );
};

const EditorToolbar: React.FC<{
  canUndo: () => boolean;
  canRedo: () => boolean;
  undo: () => void;
  redo: () => void;
  selectedTool: ToolType;
  setSelectedTool: (tool: ToolType) => void;
  showCalculator: boolean;
  setShowCalculator: (show: boolean) => void;
  showGrid: boolean;
  toggleGrid: () => void;
  showRulers: boolean;
  toggleRulers: () => void;
  zoom: number;
  zoomIn: () => void;
  zoomOut: () => void;
  pageLayoutId: string;
  handleLayoutChange: (id: string) => void;
  headerConfig: { enabled: boolean };
  footerConfig: { enabled: boolean };
  toggleHeader: () => void;
  toggleFooter: () => void;
  manualSave: () => void;
  handleExportJSON: () => void;
  handleExportPDF: () => void;
  exportingPDF?: boolean;
  fileInputRef: React.RefObject<HTMLInputElement>;
  handleImportJSON: (e: React.ChangeEvent<HTMLInputElement>) => void;
}> = (props) => {
  const toolButtonStyle = (active: boolean): React.CSSProperties => ({
    padding: "8px",
    backgroundColor: active ? "#0f766e" : "#f8fafc",
    color: active ? "white" : "#475569",
    border: "1px solid #e2e8f0",
    borderRadius: "7px",
    cursor: "pointer",
  });

  return (
    <div
      style={{
        backgroundColor: "white",
        borderBottom: "1px solid #ddd",
        padding: "10px",
        display: "flex",
        gap: "5px",
        flexWrap: "wrap",
        alignItems: "center",
      }}
    >
      {/* History */}
      <div
        style={{
          display: "flex",
          gap: "5px",
          borderRight: "1px solid #ddd",
          paddingRight: "10px",
        }}
      >
        <button
          onClick={props.undo}
          disabled={!props.canUndo()}
          title="Undo (Ctrl+Z)"
          style={toolButtonStyle(false)}
        >
          <Undo size={16} />
        </button>
        <button
          onClick={props.redo}
          disabled={!props.canRedo()}
          title="Redo (Ctrl+Y)"
          style={toolButtonStyle(false)}
        >
          <Redo size={16} />
        </button>
      </div>

      {/* Drawing Tools */}
      <div
        style={{
          display: "flex",
          gap: "5px",
          borderRight: "1px solid #ddd",
          paddingRight: "10px",
        }}
      >
        {(
          [
            {
              tool: "select" as ToolType,
              icon: <MousePointer size={16} />,
              title: "Select",
            },
            {
              tool: "text" as ToolType,
              icon: <Type size={16} />,
              title: "Text",
            },
            {
              tool: "rectangle" as ToolType,
              icon: <Square size={16} />,
              title: "Rectangle",
            },
            {
              tool: "circle" as ToolType,
              icon: <Circle size={16} />,
              title: "Circle",
            },
            {
              tool: "line" as ToolType,
              icon: <Minus size={16} />,
              title: "Line",
            },
            {
              tool: "image" as ToolType,
              icon: <Image size={16} />,
              title: "Image",
            },
            {
              tool: "signature" as ToolType,
              icon: <PenTool size={16} />,
              title: "Signature",
            },
          ] as const
        ).map(({ tool, icon, title }) => (
          <button
            key={tool}
            onClick={() => props.setSelectedTool(tool)}
            title={title}
            style={toolButtonStyle(props.selectedTool === tool)}
          >
            {icon}
          </button>
        ))}
      </div>

      {/* Interactive Tools */}
      <div
        style={{
          display: "flex",
          gap: "5px",
          borderRight: "1px solid #ddd",
          paddingRight: "10px",
        }}
      >
        <button
          onClick={() => props.setShowCalculator(!props.showCalculator)}
          title="Calculator"
          style={toolButtonStyle(props.showCalculator)}
        >
          <CalcIcon size={16} />
        </button>
      </div>

      {/* View Controls */}
      <div
        style={{
          display: "flex",
          gap: "5px",
          borderRight: "1px solid #ddd",
          paddingRight: "10px",
        }}
      >
        <button
          onClick={props.toggleGrid}
          title="Toggle Grid"
          style={toolButtonStyle(props.showGrid)}
        >
          <GridIcon size={16} />
        </button>
        <button
          onClick={props.toggleRulers}
          title="Toggle Rulers"
          style={toolButtonStyle(props.showRulers)}
        >
          {props.showRulers ? <Eye size={16} /> : <EyeOff size={16} />}
        </button>
        <button
          onClick={props.zoomOut}
          title="Zoom Out"
          style={toolButtonStyle(false)}
        >
          <ZoomOut size={16} />
        </button>
        <span
          style={{
            padding: "8px",
            fontSize: 13,
            minWidth: "60px",
            textAlign: "center",
          }}
        >
          {props.zoom}%
        </span>
        <button
          onClick={props.zoomIn}
          title="Zoom In"
          style={toolButtonStyle(false)}
        >
          <ZoomIn size={16} />
        </button>
      </div>

      {/* Page Layout */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "6px",
          borderRight: "1px solid #ddd",
          paddingRight: "10px",
        }}
      >
        <span style={{ fontSize: 11, color: "#666" }}>Page</span>
        <select
          aria-label="Document page size and orientation"
          value={props.pageLayoutId}
          onChange={(e) => props.handleLayoutChange(e.target.value)}
          style={{
            padding: "6px 8px",
            fontSize: 12,
            border: "1px solid #ccc",
            borderRadius: "4px",
            backgroundColor: "white",
          }}
        >
          {PAGE_LAYOUTS.map((layout) => (
            <option key={layout.id} value={layout.id}>
              {layout.label}
            </option>
          ))}
          <option value="custom">Custom</option>
        </select>
      </div>

      {/* Header/Footer */}
      <div
        style={{
          display: "flex",
          gap: "5px",
          borderRight: "1px solid #ddd",
          paddingRight: "10px",
        }}
      >
        <button
          onClick={props.toggleHeader}
          style={toolButtonStyle(props.headerConfig.enabled)}
        >
          Header
        </button>
        <button
          onClick={props.toggleFooter}
          style={toolButtonStyle(props.footerConfig.enabled)}
        >
          Footer
        </button>
      </div>

      {/* Actions */}
      <div style={{ marginLeft: "auto", display: "flex", gap: "5px" }}>
        <button
          onClick={props.manualSave}
          style={{
            padding: "8px 12px",
            backgroundColor: "#0f766e",
            color: "white",
            border: "none",
            borderRadius: "4px",
            cursor: "pointer",
            fontSize: 11,
            display: "flex",
            alignItems: "center",
            gap: "6px",
          }}
        >
          <Save size={14} /> Save locally
        </button>
        <button
          onClick={props.handleExportJSON}
          style={{
            padding: "8px 12px",
            backgroundColor: "#f8fafc",
            color: "#475569",
            border: "1px solid #e2e8f0",
            borderRadius: "4px",
            cursor: "pointer",
            fontSize: 11,
            display: "flex",
            alignItems: "center",
            gap: "6px",
          }}
        >
          <FileJson size={14} /> JSON
        </button>
        <button
          onClick={props.handleExportPDF}
          disabled={props.exportingPDF}
          style={{
            padding: "8px 12px",
            backgroundColor: "#0f766e",
            color: "white",
            border: "none",
            borderRadius: "4px",
            cursor: "pointer",
            fontSize: 11,
            display: "flex",
            alignItems: "center",
            gap: "6px",
          }}
        >
          <Download size={14} /> {props.exportingPDF ? "Opening…" : "Print / PDF"}
        </button>
        <input
          ref={props.fileInputRef}
          type="file"
          aria-label="Import a document JSON file"
          accept=".json"
          onChange={props.handleImportJSON}
          style={{ display: "none" }}
        />
        <button
          onClick={() => props.fileInputRef.current?.click()}
          style={{
            padding: "8px 12px",
            backgroundColor: "#f8fafc",
            color: "#475569",
            border: "1px solid #e2e8f0",
            borderRadius: "4px",
            cursor: "pointer",
            fontSize: 11,
            display: "flex",
            alignItems: "center",
            gap: "6px",
          }}
        >
          <Upload size={14} /> Import
        </button>
      </div>
    </div>
  );
};

const RightSidebar: React.FC<{
  elements: EditorElement[];
  selectedElement: string | null;
  selectElement: (id: string | null) => void;
  updateElement: (id: string, updates: Partial<EditorElement>) => void;
  deleteElement: (id: string) => void;
  duplicateElement: (id: string) => void;
  reorderElement: (
    id: string,
    direction: "up" | "down" | "top" | "bottom",
  ) => void;
}> = (props) => (
  <div
    style={{
      width: "300px",
      backgroundColor: "white",
      borderLeft: "1px solid #ddd",
      display: "flex",
      flexDirection: "column",
    }}
  >
    {/* Layers Panel */}
    <div style={{ padding: "15px", borderBottom: "1px solid #ddd" }}>
      <h4 style={{ margin: 0, fontSize: 14 }}>Layers</h4>
    </div>
    <div
      style={{
        flex: 1,
        overflowY: "auto",
        padding: "10px",
        maxHeight: "200px",
      }}
    >
      {[...props.elements].reverse().map((el) => (
        <div
          key={el.id}
          onClick={() => props.selectElement(el.id)}
          style={{
            padding: "10px",
            marginBottom: "5px",
            backgroundColor:
              props.selectedElement === el.id ? "#e8f4f8" : "#f8f9fa",
            border:
              props.selectedElement === el.id
                ? "2px solid #0066cc"
                : "1px solid #ddd",
            borderRadius: "4px",
            cursor: "pointer",
            fontSize: 11,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            {el.type === "text" && <Type size={14} />}
            {el.type === "rectangle" && <Square size={14} />}
            {el.type === "circle" && <Circle size={14} />}
            {el.type === "line" && <Minus size={14} />}
            {el.type === "image" && <Image size={14} />}
            {el.type === "table" && <Layers size={14} />}
            {el.type === "signature" && <PenTool size={14} />}
            <span>{el.name || el.id}</span>
          </div>
          <div style={{ display: "flex", gap: "5px" }}>
            {el.locked && <Lock size={12} color="#ff6b6b" />}
            {!el.visible && <EyeOff size={12} color="#999" />}
          </div>
        </div>
      ))}
    </div>

    {/* Property Panel */}
    <div style={{ flex: 2, borderTop: "1px solid #ddd", overflowY: "auto" }}>
      <PropertyPanel
        element={
          props.elements.find((el) => el.id === props.selectedElement) || null
        }
        onUpdate={props.updateElement}
        onDelete={props.deleteElement}
        onDuplicate={props.duplicateElement}
        onReorder={props.reorderElement}
      />
    </div>
  </div>
);

const PreviewTab: React.FC<{
  pageConfig: PageConfig;
  elements: EditorElement[];
  renderElement: (el: EditorElement) => React.ReactNode;
  handleExportPDF: () => void | Promise<void>;
}> = ({ pageConfig, elements, renderElement, handleExportPDF }) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const reference = useEditorStore((state) => state.formData.quotationNumber);
  const pageWidth =
    Number.isFinite(pageConfig.width) && pageConfig.width > 0
      ? pageConfig.width
      : 794;
  const pageHeight =
    Number.isFinite(pageConfig.height) && pageConfig.height > 0
      ? pageConfig.height
      : 1123;
  const widthMm = (pageWidth * 25.4) / 96;
  const heightMm = (pageHeight * 25.4) / 96;

  useLayoutEffect(() => {
    const store = useEditorStore.getState();
    store.selectElement(null);
    store.stopEditing();
  }, []);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const fit = () =>
      setScale(Math.min(1, Math.max(0, viewport.clientWidth / pageWidth)));
    fit();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(fit);
      observer.observe(viewport);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [pageWidth]);

  const exportPDF = async () => {
    setExporting(true);
    setActionError(null);
    try {
      await handleExportPDF();
    } catch {
      setActionError(
        "The PDF preview could not open. Allow pop-ups for this site, then try again.",
      );
    } finally {
      setExporting(false);
    }
  };

  const printDocument = () => {
    setActionError(null);
    if (!paperRef.current) return;
    const printWindow = window.open("", "_blank", "width=960,height=800");
    if (!printWindow) {
      setActionError("Allow pop-ups for this site to open the print preview.");
      return;
    }
    printWindow.opener = null;
    const paper = paperRef.current.cloneNode(true) as HTMLDivElement;
    paper.removeAttribute("inert");
    paper.removeAttribute("aria-hidden");
    paper.style.transform = "none";
    paper.style.position = "relative";
    paper.style.pointerEvents = "none";
    paper.style.boxShadow = "none";
    paper.style.margin = "0";
    paper
      .querySelectorAll("script,iframe,object,embed,style,link")
      .forEach((node) => node.remove());
    paper.querySelectorAll("*").forEach((node) => {
      node.removeAttribute("contenteditable");
      node.removeAttribute("tabindex");
      for (const attribute of Array.from(node.attributes))
        if (attribute.name.toLowerCase().startsWith("on"))
          node.removeAttribute(attribute.name);
    });
    printWindow.document.title = reference
      ? `${reference} — print`
      : "Quotation — print";
    printWindow.document.documentElement.lang =
      document.documentElement.lang || "en";
    const base = printWindow.document.createElement("base");
    base.href = `${window.location.origin}/`;
    const style = printWindow.document.createElement("style");
    style.textContent = `@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; } * { box-sizing: border-box; } html, body { margin: 0; padding: 0; width: ${pageWidth}px; background: white; font-family: Arial, sans-serif; print-color-adjust: exact; -webkit-print-color-adjust: exact; }`;
    printWindow.document.head.append(base, style);
    printWindow.document.body.replaceChildren(paper);
    printWindow.addEventListener("afterprint", () => printWindow.close(), {
      once: true,
    });
    const imagesReady = Promise.all(
      Array.from(printWindow.document.images).map((image) =>
        image.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              image.addEventListener("load", () => resolve(), { once: true });
              image.addEventListener("error", () => resolve(), { once: true });
            }),
      ),
    );
    void Promise.all([printWindow.document.fonts.ready, imagesReady])
      .then(() => {
        if (!printWindow.closed) {
          printWindow.focus();
          printWindow.print();
        }
      })
      .catch(() => {
        printWindow.close();
        setActionError(
          "The print preview could not be prepared. Please try again.",
        );
      });
  };

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden bg-[#edf1f3] p-4 sm:p-6">
      <div className="mx-auto w-full max-w-5xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="workspace-eyebrow mb-2">Final check</p>
            <h3 className="text-lg font-semibold tracking-tight text-slate-950">
              Document preview
            </h3>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              A read-only view of your page. Export or print when you're ready.
            </p>
          </div>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <button
              type="button"
              onClick={() => void exportPDF()}
              disabled={exporting}
              aria-busy={exporting}
              className="workspace-button-primary min-w-0 flex-1 justify-center sm:flex-none"
            >
              <Download size={15} aria-hidden="true" />
              {exporting ? "Opening PDF…" : "Export PDF"}
            </button>
            <button
              type="button"
              onClick={printDocument}
              disabled={exporting}
              className="workspace-button-secondary min-w-0 flex-1 justify-center sm:flex-none"
            >
              <Printer size={15} aria-hidden="true" />
              Print
            </button>
          </div>
        </div>
        {actionError && (
          <p
            role="alert"
            className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs leading-5 text-rose-800"
          >
            {actionError}
          </p>
        )}
        <div className="mb-4 flex flex-wrap justify-between gap-2 text-[10px] font-medium text-slate-400">
          <span>
            {reference || "Document draft"} · {widthMm.toFixed(1)} ×{" "}
            {heightMm.toFixed(1)} mm
          </span>
          <span>Fit to width · {Math.round(scale * 100)}%</span>
        </div>
        <div ref={viewportRef} className="min-w-0 w-full">
          <div
            className="relative mx-auto"
            role="img"
            aria-label={`Read-only document preview${reference ? ` for ${reference}` : ""}. Use Export PDF or Print for a full-size copy.`}
            style={{ width: pageWidth * scale, height: pageHeight * scale }}
          >
            <div
              ref={(node) => {
                paperRef.current = node;
                node?.setAttribute("inert", "");
              }}
              aria-hidden="true"
              style={{
                width: pageWidth,
                minHeight: pageHeight,
                backgroundColor: "white",
                boxShadow: "0 4px 24px rgba(15, 23, 42, 0.08)",
                position: "absolute",
                left: 0,
                top: 0,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
                pointerEvents: "none",
                overflow: "hidden",
              }}
            >
              {elements.filter((element) => element.visible).map(renderElement)}
            </div>
          </div>
        </div>
        <p className="mt-5 text-center text-[11px] leading-5 text-slate-400">
          The page fits your screen. Export and print retain the selected paper
          dimensions.
        </p>
      </div>
    </div>
  );
};

export default CoveringLetterEditor;
