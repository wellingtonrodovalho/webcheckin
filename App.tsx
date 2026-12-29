
import React, { useState, useEffect, useRef } from 'react';
import { FormStep, FullFormData, PROPERTIES } from './types';
import { saveToGoogleSheets } from './services/externalServices';
import { extractDocumentData } from './services/geminiService';
import StepIndicator from './components/StepIndicator';
import FileUpload, { ExtractFeedback } from './components/FileUpload';
import SelfieCapture from './components/SelfieCapture';
import Logo from './components/Logo';
import { AdminPanel } from './components/AdminPanel';
import { Language, TRANSLATIONS } from './translations';

const App: React.FC = () => {
  const [lang, setLang] = useState<Language>('pt');
  const t = TRANSLATIONS[lang];
  const [step, setStep] = useState<FormStep>(FormStep.CONSENT);
  const [loading, setLoading] = useState(false);
  const [isOtherReason, setIsOtherReason] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  
  const [formData, setFormData] = useState<FullFormData>({
    reservation: {
      startDate: '',
      endDate: '',
      guestCount: 1,
      reasonForVisit: 'Férias/Lazer',
      hasVehicle: false,
      vehicleBrand: '',
      vehicleModel: '',
      vehicleColor: '',
      vehiclePlate: '',
      propertyId: '',
      totalValue: 0,
      securityDepositValue: 0,
      hasSecurityDeposit: false,
      bookingSource: '',
      observations: ''
    },
    pet: {
      hasPet: false,
      name: '',
      breed: '',
      species: 'Cão/Gato',
    },
    mainGuest: {
      fullName: '',
      cpf: '',
      rg: '',
      nationality: 'Brasileira',
      email: '',
      phone: '',
      address: '',
      addressStreet: '',
      addressComplement: '',
      addressDistrict: '',
      addressCityState: '',
      addressZipCode: '',
      maritalStatus: '',
      profession: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      emergencyContactRelationship: ''
    },
    companions: [],
    lgpdConsent: false
  });

  interface BalloonItem {
    id: string;
    label: string;
    fieldElementId: string;
    description?: string;
  }

  const [resErrors, setResErrors] = useState<Record<string, string>>({});
  const [guestErrors, setGuestErrors] = useState<Record<string, string>>({});
  const [compErrors, setCompErrors] = useState<Record<string, string>>({});
  const [extractingMainDoc, setExtractingMainDoc] = useState(false);
  const [mainDocFeedback, setMainDocFeedback] = useState<ExtractFeedback | null>(null);
  const [extractingCompDocs, setExtractingCompDocs] = useState<Record<number, boolean>>({});
  const [compDocFeedback, setCompDocFeedback] = useState<Record<number, ExtractFeedback | null>>({});
  const [validationBalloon, setValidationBalloon] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    items: BalloonItem[];
  }>({
    isOpen: false,
    title: '',
    message: '',
    items: []
  });

  // Ler parâmetros de URL no carregamento inicial para facilitar preenchimento automático
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const propParam = params.get('imovel') || params.get('propertyId') || params.get('property') || params.get('id') || params.get('flat');
      const sourceParam = params.get('origem') || params.get('source') || params.get('plataforma');
      const startParam = params.get('checkin') || params.get('entrada') || params.get('startDate');
      const endParam = params.get('checkout') || params.get('saida') || params.get('endDate');
      const guestParam = params.get('hospedes') || params.get('guests') || params.get('guestCount');

      setFormData(prev => {
        let matchedPropId = prev.reservation.propertyId;
        if (propParam) {
          const match = PROPERTIES.find(p => 
            p.id === propParam || 
            p.name.toLowerCase().includes(propParam.toLowerCase()) ||
            p.address.toLowerCase().includes(propParam.toLowerCase())
          );
          if (match) matchedPropId = match.id;
        }

        let matchedSource = prev.reservation.bookingSource;
        if (sourceParam) {
          const s = sourceParam.toLowerCase();
          if (s.includes('airbnb')) matchedSource = 'Airbnb';
          else if (s.includes('booking')) matchedSource = 'Booking.com';
          else if (s.includes('aluga') || s.includes('goias')) matchedSource = 'alugagoias.com.br';
          else matchedSource = 'Outros';
        }

        let parsedGuestCount = prev.reservation.guestCount;
        if (guestParam) {
          const num = parseInt(guestParam, 10);
          if (!isNaN(num) && num >= 1) parsedGuestCount = num;
        }

        return {
          ...prev,
          reservation: {
            ...prev.reservation,
            propertyId: matchedPropId,
            bookingSource: matchedSource,
            startDate: startParam || prev.reservation.startDate,
            endDate: endParam || prev.reservation.endDate,
            guestCount: parsedGuestCount
          }
        };
      });
    } catch (err) {
      console.error('Erro ao ler parâmetros da URL:', err);
    }
  }, []);

  const selectedProperty = PROPERTIES.find(p => p.id === formData.reservation.propertyId) || PROPERTIES[0];
  const isPetAllowedProperty = selectedProperty.petAllowed;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  const nextStep = () => {
    if (step === FormStep.MAIN_GUEST && !isPetAllowedProperty) {
      setStep(FormStep.COMPANIONS);
    } else {
      setStep(prev => prev + 1);
    }
  };

  const prevStep = () => {
    if (step === FormStep.COMPANIONS && !isPetAllowedProperty) {
      setStep(FormStep.MAIN_GUEST);
    } else {
      setStep(prev => prev - 1);
    }
  };

  const handleReservationChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target as HTMLInputElement;
    const val = type === 'checkbox' ? (e.target as HTMLInputElement).checked : value;

    // Limpar erro específico do campo modificado
    if (resErrors[name]) {
      setResErrors(prev => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    }

    setFormData(prev => {
      const nextReservation = {
        ...prev.reservation,
        [name]: (name === 'guestCount' || name === 'totalValue' || name === 'securityDepositValue') 
          ? (value === '' ? 0 : parseFloat(value)) 
          : val
      };
      
      let nextPet = prev.pet;
      if (name === 'propertyId') {
        const targetProp = PROPERTIES.find(p => p.id === value);
        const isPetAllowed = targetProp ? targetProp.petAllowed : false;
        if (!isPetAllowed) {
          nextPet = { ...prev.pet, hasPet: false };
        }
        if (targetProp && prev.reservation.guestCount > targetProp.capacity) {
          nextReservation.guestCount = targetProp.capacity;
        }
      }

      return {
        ...prev,
        reservation: nextReservation,
        pet: nextPet
      };
    });
  };

  // Validação explícita da Etapa de Consentimento LGPD
  const handleContinueConsent = () => {
    if (!formData.lgpdConsent) {
      setResErrors(prev => ({ ...prev, lgpdConsent: 'Concordância obrigatória' }));
      setValidationBalloon({
        isOpen: true,
        title: '⚠️ Informação Necessária Não Marcada',
        message: 'Há informação necessária que não foi marcada ou respondida para prosseguir. Por favor, marque a caixa de concordância abaixo:',
        items: [
          {
            id: 'lgpdConsent',
            label: 'Autorização de Uso dos Dados (LGPD)',
            fieldElementId: 'field_lgpdConsent',
            description: 'Marque a caixa para autorizar o uso dos seus dados para a locação/autorização'
          }
        ]
      });
      const elem = document.getElementById('field_lgpdConsent');
      if (elem) elem.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setResErrors({});
    setValidationBalloon(prev => ({ ...prev, isOpen: false }));
    nextStep();
  };

  // Validação explícita da Etapa de Reserva com feedback visual imediato e balão de alerta
  const handleContinueReservation = () => {
    const errors: Record<string, string> = {};
    const missingItems: BalloonItem[] = [];

    if (!formData.reservation.propertyId) {
      errors.propertyId = t.resErrorProperty;
      missingItems.push({
        id: 'propertyId',
        label: 'Imóvel da Reserva',
        fieldElementId: 'field_propertyId',
        description: 'Selecione o flat ou apartamento da sua estadia'
      });
    }
    if (!formData.reservation.bookingSource) {
      errors.bookingSource = t.resErrorSource;
      missingItems.push({
        id: 'bookingSource',
        label: 'Origem da Reserva (Airbnb, Booking.com, etc.)',
        fieldElementId: 'field_bookingSource',
        description: 'Marque onde você efetuou a reserva'
      });
    }
    if (!formData.reservation.startDate) {
      errors.startDate = t.resErrorCheckin;
      missingItems.push({
        id: 'startDate',
        label: 'Data de Entrada (Check-in)',
        fieldElementId: 'field_startDate',
        description: 'Informe o dia de início da sua hospedagem'
      });
    }
    if (!formData.reservation.endDate) {
      errors.endDate = t.resErrorCheckout;
      missingItems.push({
        id: 'endDate',
        label: 'Data de Saída (Check-out)',
        fieldElementId: 'field_endDate',
        description: 'Informe o dia de saída da hospedagem'
      });
    } else if (formData.reservation.startDate && formData.reservation.endDate <= formData.reservation.startDate) {
      errors.endDate = t.resErrorDateOrder;
      missingItems.push({
        id: 'endDate',
        label: 'Data de Saída Inválida',
        fieldElementId: 'field_endDate',
        description: 'A data de saída precisa ser posterior à data de entrada'
      });
    }
    if (isOtherReason && !formData.reservation.reasonForVisit.trim()) {
      errors.reasonForVisit = t.resErrorReason;
      missingItems.push({
        id: 'reasonForVisit',
        label: 'Motivo da Viagem',
        fieldElementId: 'field_reasonForVisit',
        description: 'Digite o motivo da sua visita'
      });
    }

    if (missingItems.length > 0) {
      setResErrors(errors);
      setValidationBalloon({
        isOpen: true,
        title: '⚠️ Informações Necessárias Pendentes',
        message: 'Há informações necessárias que não foram marcadas ou respondidas para prosseguir. Os campos foram destacados em vermelho no formulário:',
        items: missingItems
      });

      const firstKey = missingItems[0].fieldElementId;
      const elem = document.getElementById(firstKey);
      if (elem) {
        elem.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    setResErrors({});
    setValidationBalloon(prev => ({ ...prev, isOpen: false }));
    nextStep();
  };

  // Validação explícita da Etapa do Titular com balão de alerta
  const handleContinueMainGuest = () => {
    const errors: Record<string, string> = {};
    const missingItems: BalloonItem[] = [];

    if (!formData.mainGuest.fullName.trim()) {
      errors.fullName = t.guestErrorFullName;
      missingItems.push({ id: 'fullName', label: 'Nome Completo do Titular', fieldElementId: 'field_fullName', description: 'Digite seu nome completo' });
    }
    if (!formData.mainGuest.cpf.trim()) {
      errors.cpf = t.guestErrorCpf;
      missingItems.push({ id: 'cpf', label: 'CPF do Titular', fieldElementId: 'field_cpf', description: 'Digite o CPF para registro' });
    }
    if (!formData.mainGuest.phone.trim()) {
      errors.phone = t.guestErrorPhone;
      missingItems.push({ id: 'phone', label: 'Telefone / WhatsApp', fieldElementId: 'field_phone', description: 'Informe seu telefone de contato' });
    }
    if (!formData.mainGuest.addressZipCode.trim()) {
      errors.addressZipCode = t.guestErrorZip;
      missingItems.push({ id: 'addressZipCode', label: 'CEP do Endereço', fieldElementId: 'field_addressZipCode', description: 'Informe o CEP para localização' });
    }
    if (!formData.mainGuest.addressStreet.trim()) {
      errors.addressStreet = t.guestErrorStreet;
      missingItems.push({ id: 'addressStreet', label: 'Logradouro (Rua/Avenida) e Número', fieldElementId: 'field_addressStreet', description: 'Informe seu endereço residencial' });
    }
    if (!formData.mainGuest.documentFile) {
      errors.documentFile = t.guestErrorDoc;
      missingItems.push({ id: 'documentFile', label: 'Foto ou PDF do Documento', fieldElementId: 'field_documentFile', description: 'Anexe seu RG, CNH ou Passaporte' });
    }
    if (!formData.mainGuest.selfieFile) {
      errors.selfieFile = t.guestErrorSelfie;
      missingItems.push({ id: 'selfieFile', label: 'Selfie de Confirmação', fieldElementId: 'field_selfieFile', description: 'Tire uma foto sua para confirmação facial' });
    }

    if (missingItems.length > 0) {
      setGuestErrors(errors);
      setValidationBalloon({
        isOpen: true,
        title: '⚠️ Dados do Titular Pendentes',
        message: 'Há informações necessárias que não foram preenchidas ou anexadas no cadastro do titular. Veja os campos em vermelho:',
        items: missingItems
      });

      const firstKey = missingItems[0].fieldElementId;
      const elem = document.getElementById(firstKey);
      if (elem) {
        elem.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    setGuestErrors({});
    setValidationBalloon(prev => ({ ...prev, isOpen: false }));
    nextStep();
  };

  const [searchingCep, setSearchingCep] = useState(false);
  const [cepError, setCepError] = useState('');

  const lookupCep = async (cepValue: string) => {
    const cleanCep = cepValue.replace(/\D/g, '');
    if (cleanCep.length !== 8) {
      setCepError(t.guestZipError);
      return;
    }
    setSearchingCep(true);
    setCepError('');
    try {
      const response = await fetch(`https://viacep.com.br/ws/${cleanCep}/json/`);
      const data = await response.json();
      if (data.erro) {
        setCepError(t.guestZipError);
      } else {
        setFormData(prev => {
          const updatedGuest = {
            ...prev.mainGuest,
            addressStreet: data.logradouro || '',
            addressDistrict: data.bairro || '',
            addressCityState: `${data.localidade} - ${data.uf}`,
            addressZipCode: data.cep || cepValue
          };
          
          const parts = [];
          if (updatedGuest.addressStreet) parts.push(updatedGuest.addressStreet);
          if (updatedGuest.addressComplement) parts.push(updatedGuest.addressComplement);
          if (updatedGuest.addressDistrict) parts.push(`Bairro: ${updatedGuest.addressDistrict}`);
          if (updatedGuest.addressCityState) parts.push(updatedGuest.addressCityState);
          if (updatedGuest.addressZipCode) parts.push(`CEP: ${updatedGuest.addressZipCode}`);
          updatedGuest.address = parts.join(', ');
          
          return { ...prev, mainGuest: updatedGuest };
        });
      }
    } catch (err) {
      setCepError(t.guestZipError);
    } finally {
      setSearchingCep(false);
    }
  };

  const handleMainGuestChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    if (guestErrors[name]) {
      setGuestErrors(prev => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    }

    setFormData(prev => {
      const updatedGuest = { ...prev.mainGuest, [name]: value };
      
      if (['addressStreet', 'addressComplement', 'addressDistrict', 'addressCityState', 'addressZipCode'].includes(name)) {
        const parts = [];
        if (updatedGuest.addressStreet) parts.push(updatedGuest.addressStreet);
        if (updatedGuest.addressComplement) parts.push(updatedGuest.addressComplement);
        if (updatedGuest.addressDistrict) parts.push(`Bairro: ${updatedGuest.addressDistrict}`);
        if (updatedGuest.addressCityState) parts.push(updatedGuest.addressCityState);
        if (updatedGuest.addressZipCode) parts.push(`CEP: ${updatedGuest.addressZipCode}`);
        updatedGuest.address = parts.join(', ');
      }
      
      return { ...prev, mainGuest: updatedGuest };
    });
  };

  const handlePetToggle = (hasPet: boolean) => {
    setFormData(prev => ({ ...prev, pet: { ...prev.pet, hasPet: isPetAllowedProperty ? hasPet : false } }));
  };

  const handlePetChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, pet: { ...prev.pet, [name]: value } }));
  };

  const handleCompanionChange = (index: number, name: string, value: string) => {
    const errorKey = `comp_${index}_${name}`;
    if (compErrors[errorKey]) {
      setCompErrors(prev => {
        const next = { ...prev };
        delete next[errorKey];
        return next;
      });
    }

    setFormData(prev => {
      const newCompanions = [...prev.companions];
      if (!newCompanions[index]) {
        newCompanions[index] = { 
          id: Math.random().toString(), 
          name: '', 
          rg: '', 
          cpf: '', 
          email: '', 
          phone: '', 
          documentNumber: '' 
        };
      }
      newCompanions[index] = { ...newCompanions[index], [name]: value };
      // Mapeamento de compatibilidade para documentNumber
      if (name === 'cpf') {
        newCompanions[index].documentNumber = value;
      } else if (name === 'rg' && !newCompanions[index].cpf) {
        newCompanions[index].documentNumber = value;
      }
      return { ...prev, companions: newCompanions };
    });
  };

  const handleUpload = (role: 'main' | 'companion' | 'pet', index?: number) => async (base64: string, ocrFiles?: string[]) => {
    if (role === 'main') {
      setFormData(prev => ({ ...prev, mainGuest: { ...prev.mainGuest, documentFile: base64 } }));
      setGuestErrors(prev => {
        const next = { ...prev };
        delete next.documentFile;
        return next;
      });

      setExtractingMainDoc(true);
      setMainDocFeedback(null);
      try {
        const filesToRead = ocrFiles && ocrFiles.length > 0 ? ocrFiles : [base64];
        const extracted = await extractDocumentData(filesToRead);
        const filledLabels: string[] = [];

        if (extracted.fullName) filledLabels.push(t.docFieldName);
        if (extracted.cpf) filledLabels.push(t.docFieldCpf);
        if (extracted.rg) filledLabels.push(t.docFieldRg);
        if (extracted.addressStreet || extracted.addressZipCode || extracted.addressCityState) {
          filledLabels.push(t.docFieldAddress);
        }

        if (filledLabels.length > 0) {
          setFormData(prev => {
            const updatedGuest = {
              ...prev.mainGuest,
              fullName: extracted.fullName || prev.mainGuest.fullName,
              cpf: extracted.cpf || prev.mainGuest.cpf,
              rg: extracted.rg || prev.mainGuest.rg,
              nationality: extracted.nationality || prev.mainGuest.nationality,
              addressStreet: extracted.addressStreet || prev.mainGuest.addressStreet,
              addressDistrict: extracted.addressDistrict || prev.mainGuest.addressDistrict,
              addressCityState: extracted.addressCityState || prev.mainGuest.addressCityState,
              addressZipCode: extracted.addressZipCode || prev.mainGuest.addressZipCode,
            };

            const parts = [];
            if (updatedGuest.addressStreet) parts.push(updatedGuest.addressStreet);
            if (updatedGuest.addressComplement) parts.push(updatedGuest.addressComplement);
            if (updatedGuest.addressDistrict) parts.push(`Bairro: ${updatedGuest.addressDistrict}`);
            if (updatedGuest.addressCityState) parts.push(updatedGuest.addressCityState);
            if (updatedGuest.addressZipCode) parts.push(`CEP: ${updatedGuest.addressZipCode}`);
            if (parts.length > 0) {
              updatedGuest.address = parts.join(', ');
            }

            return { ...prev, mainGuest: updatedGuest };
          });

          setGuestErrors(prev => {
            const next = { ...prev };
            if (extracted.fullName) delete next.fullName;
            if (extracted.cpf) delete next.cpf;
            if (extracted.addressStreet) delete next.addressStreet;
            if (extracted.addressZipCode) delete next.addressZipCode;
            return next;
          });

          if (extracted.addressZipCode && !extracted.addressStreet) {
            lookupCep(extracted.addressZipCode);
          }

          setMainDocFeedback({
            type: 'success',
            message: t.docAutoExtractSuccess.replace('{fields}', filledLabels.join(', ')),
          });
        } else {
          setMainDocFeedback({
            type: 'warning',
            message: t.docAutoExtractPartialWarning,
          });
        }
      } catch (err: any) {
        setMainDocFeedback({
          type: 'error',
          message: err?.message || t.docAutoExtractError,
        });
      } finally {
        setExtractingMainDoc(false);
      }
    }
    else if (role === 'pet') setFormData(prev => ({ ...prev, pet: { ...prev.pet, vaccineFile: base64 } }));
    else if (index !== undefined) {
      const errorKey = `comp_${index}_documentFile`;
      setCompErrors(prev => {
        if (!prev[errorKey]) return prev;
        const next = { ...prev };
        delete next[errorKey];
        return next;
      });
      setFormData(prev => {
        const newCompanions = [...prev.companions];
        if (!newCompanions[index]) {
          newCompanions[index] = {
            id: Math.random().toString(),
            name: '',
            rg: '',
            cpf: '',
            email: '',
            phone: '',
            documentNumber: ''
          };
        }
        newCompanions[index] = { ...newCompanions[index], documentFile: base64 };
        return { ...prev, companions: newCompanions };
      });

      setExtractingCompDocs(prev => ({ ...prev, [index]: true }));
      setCompDocFeedback(prev => ({ ...prev, [index]: null }));
      try {
        const filesToRead = ocrFiles && ocrFiles.length > 0 ? ocrFiles : [base64];
        const extracted = await extractDocumentData(filesToRead);
        const filledLabels: string[] = [];

        if (extracted.fullName) filledLabels.push(t.docFieldName);
        if (extracted.cpf) filledLabels.push(t.docFieldCpf);
        if (extracted.rg) filledLabels.push(t.docFieldRg);

        if (filledLabels.length > 0) {
          setFormData(prev => {
            const newCompanions = [...prev.companions];
            const current = newCompanions[index] || {
              id: Math.random().toString(),
              name: '',
              rg: '',
              cpf: '',
              email: '',
              phone: '',
              documentNumber: ''
            };
            const nextCpf = extracted.cpf || current.cpf;
            const nextRg = extracted.rg || current.rg;
            newCompanions[index] = {
              ...current,
              name: extracted.fullName || current.name,
              cpf: nextCpf,
              rg: nextRg,
              documentNumber: nextCpf || nextRg || current.documentNumber,
            };
            return { ...prev, companions: newCompanions };
          });

          setCompErrors(prev => {
            const next = { ...prev };
            if (extracted.fullName) delete next[`comp_${index}_name`];
            if (extracted.cpf) delete next[`comp_${index}_cpf`];
            if (extracted.rg) delete next[`comp_${index}_rg`];
            return next;
          });

          setCompDocFeedback(prev => ({
            ...prev,
            [index]: {
              type: 'success',
              message: t.docAutoExtractSuccess.replace('{fields}', filledLabels.join(', ')),
            },
          }));
        } else {
          setCompDocFeedback(prev => ({
            ...prev,
            [index]: {
              type: 'warning',
              message: t.docAutoExtractPartialWarning,
            },
          }));
        }
      } catch (err: any) {
        setCompDocFeedback(prev => ({
          ...prev,
          [index]: {
            type: 'error',
            message: err?.message || t.docAutoExtractError,
          },
        }));
      } finally {
        setExtractingCompDocs(prev => ({ ...prev, [index]: false }));
      }
    }
  };

  const finalizeProcess = async () => {
    // Validação explícita dos acompanhantes (incluindo documento de identidade)
    if (formData.reservation.guestCount > 1) {
      const errors: Record<string, string> = {};
      const missingItems: BalloonItem[] = [];

      for (let i = 0; i < formData.reservation.guestCount - 1; i++) {
        const companion = formData.companions[i];
        const guestLabel = `${t.compGuestLabel} ${i + 2}`;

        if (!companion?.name?.trim()) {
          errors[`comp_${i}_name`] = t.compErrorName;
          missingItems.push({
            id: `comp_${i}_name`,
            label: `${guestLabel}: ${t.compErrorName}`,
            fieldElementId: `field_comp_${i}_name`,
            description: 'Informe o nome completo do acompanhante'
          });
        }
        if (!companion?.cpf?.trim()) {
          errors[`comp_${i}_cpf`] = t.compErrorCpf;
          missingItems.push({
            id: `comp_${i}_cpf`,
            label: `${guestLabel}: ${t.compErrorCpf}`,
            fieldElementId: `field_comp_${i}_cpf`,
            description: 'Informe o CPF ou documento fiscal'
          });
        }
        if (!companion?.rg?.trim()) {
          errors[`comp_${i}_rg`] = t.compErrorRg;
          missingItems.push({
            id: `comp_${i}_rg`,
            label: `${guestLabel}: ${t.compErrorRg}`,
            fieldElementId: `field_comp_${i}_rg`,
            description: 'Informe o RG ou documento de identidade'
          });
        }
        if (!companion?.email?.trim()) {
          errors[`comp_${i}_email`] = t.compErrorEmail;
          missingItems.push({
            id: `comp_${i}_email`,
            label: `${guestLabel}: ${t.compErrorEmail}`,
            fieldElementId: `field_comp_${i}_email`,
            description: 'Informe o e-mail do acompanhante'
          });
        }
        if (!companion?.phone?.trim()) {
          errors[`comp_${i}_phone`] = t.compErrorPhone;
          missingItems.push({
            id: `comp_${i}_phone`,
            label: `${guestLabel}: ${t.compErrorPhone}`,
            fieldElementId: `field_comp_${i}_phone`,
            description: 'Informe o telefone ou WhatsApp'
          });
        }
        if (!companion?.documentFile) {
          errors[`comp_${i}_documentFile`] = t.compErrorDoc;
          missingItems.push({
            id: `comp_${i}_documentFile`,
            label: `${guestLabel}: ${t.compErrorDoc}`,
            fieldElementId: `field_comp_${i}_documentFile`,
            description: 'Anexe a foto ou PDF do documento de identidade'
          });
        }
      }

      if (missingItems.length > 0) {
        setCompErrors(errors);
        setValidationBalloon({
          isOpen: true,
          title: '⚠️ Dados e Documentos dos Acompanhantes Pendentes',
          message: 'Há informações ou documentos obrigatórios dos acompanhantes que não foram preenchidos ou anexados. Veja os campos destacados em vermelho:',
          items: missingItems
        });

        const firstElem = document.getElementById(missingItems[0].fieldElementId);
        if (firstElem) {
          firstElem.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }

      setCompErrors({});
      setValidationBalloon(prev => ({ ...prev, isOpen: false }));
    }

    setLoading(true);
    try {
      // Garantir que enviamos apenas a quantidade correta de acompanhantes baseada no guestCount
      const trimmedCompanions = formData.companions.slice(0, formData.reservation.guestCount - 1);
      const dataToSave = { ...formData, companions: trimmedCompanions, propertyDetails: selectedProperty };
      
      const success = await saveToGoogleSheets(dataToSave);
      if (success) {
        try {
          localStorage.setItem('last_successful_submission', JSON.stringify(dataToSave));
        } catch (storageErr) {
          // Caso os anexos ultrapassem o limite do localStorage, salva resumo sem os arquivos pesados
          try {
            const lightweightCopy: FullFormData = {
              ...dataToSave,
              mainGuest: { ...dataToSave.mainGuest, documentFile: undefined, selfieFile: undefined },
              pet: { ...dataToSave.pet, vaccineFile: undefined },
              companions: dataToSave.companions.map(c => ({ ...c, documentFile: undefined }))
            };
            localStorage.setItem('last_successful_submission', JSON.stringify(lightweightCopy));
          } catch {
            // Ignora falha de cache local sem impedir a confirmação do check-in
          }
        }
        setStep(FormStep.SUCCESS);
      } else {
        setValidationBalloon({
          isOpen: true,
          title: '⚠️ Erro ao Enviar Check-in',
          message: 'Não foi possível salvar os dados agora. Verifique sua conexão e tente novamente.',
          items: []
        });
      }
    } catch (error) {
      setValidationBalloon({
        isOpen: true,
        title: '⚠️ Erro de Conexão',
        message: 'Ocorreu um erro de conexão ao enviar o formulário. Tente novamente em instantes.',
        items: []
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen pb-12 bg-slate-50 flex flex-col font-['Nunito']">
      <header className="bg-white border-b sticky top-0 z-50 shadow-sm px-6 py-4 flex justify-between items-center">
        <div className="flex items-center gap-3">
          <Logo className="w-10 h-10" />
          <h1 className="font-black text-slate-800 text-sm uppercase leading-tight">{t.wellintonName}<br/><span className="text-blue-600 text-[10px]">{t.realtorSubtitle}</span></h1>
        </div>
        <div className="flex items-center gap-3">
          {/* Language Selector */}
          <div className="flex items-center gap-1.5">
            {[
              { 
                code: 'pt', 
                label: 'PT',
                flag: (
                  <svg viewBox="0 0 32 32" className="w-4 h-4 rounded-full overflow-hidden shadow-xs border border-black/10">
                    <circle cx="16" cy="16" r="16" fill="#009c3b" />
                    <polygon points="16,4 28,16 16,28 4,16" fill="#ffdf00" />
                    <circle cx="16" cy="16" r="6" fill="#002776" />
                  </svg>
                )
              },
              { 
                code: 'en', 
                label: 'EN',
                flag: (
                  <svg viewBox="0 0 32 32" className="w-4 h-4 rounded-full overflow-hidden shadow-xs border border-black/10 bg-white">
                    <rect x="0" y="0" width="32" height="32" fill="#fff" />
                    <rect x="0" y="0" width="32" height="2.46" fill="#b22234" />
                    <rect x="0" y="4.92" width="32" height="2.46" fill="#b22234" />
                    <rect x="0" y="9.84" width="32" height="2.46" fill="#b22234" />
                    <rect x="0" y="14.76" width="32" height="2.46" fill="#b22234" />
                    <rect x="0" y="19.68" width="32" height="2.46" fill="#b22234" />
                    <rect x="0" y="24.6" width="32" height="2.46" fill="#b22234" />
                    <rect x="0" y="29.52" width="32" height="2.48" fill="#b22234" />
                    <rect x="0" y="0" width="16" height="17.2" fill="#3c3b6e" />
                    <circle cx="3" cy="3" r="0.7" fill="#fff" />
                    <circle cx="7" cy="3" r="0.7" fill="#fff" />
                    <circle cx="11" cy="3" r="0.7" fill="#fff" />
                    <circle cx="5" cy="6" r="0.7" fill="#fff" />
                    <circle cx="9" cy="6" r="0.7" fill="#fff" />
                    <circle cx="3" cy="9" r="0.7" fill="#fff" />
                    <circle cx="7" cy="9" r="0.7" fill="#fff" />
                    <circle cx="11" cy="9" r="0.7" fill="#fff" />
                    <circle cx="5" cy="12" r="0.7" fill="#fff" />
                    <circle cx="9" cy="12" r="0.7" fill="#fff" />
                    <circle cx="3" cy="15" r="0.7" fill="#fff" />
                    <circle cx="7" cy="15" r="0.7" fill="#fff" />
                    <circle cx="11" cy="15" r="0.7" fill="#fff" />
                  </svg>
                )
              },
              { 
                code: 'es', 
                label: 'ES',
                flag: (
                  <svg viewBox="0 0 32 32" className="w-4 h-4 rounded-full overflow-hidden shadow-xs border border-black/10">
                    <rect x="0" y="0" width="32" height="8" fill="#c60b1e" />
                    <rect x="0" y="8" width="32" height="16" fill="#ffc400" />
                    <rect x="0" y="24" width="32" height="8" fill="#c60b1e" />
                    <circle cx="10" cy="16" r="2" fill="#c60b1e" />
                  </svg>
                )
              }
            ].map(item => (
              <button
                key={item.code}
                type="button"
                onClick={() => setLang(item.code as Language)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[10px] font-black tracking-wider transition-all cursor-pointer ${
                  lang === item.code 
                    ? 'bg-blue-600 border-blue-600 text-white shadow-md shadow-blue-100 scale-105' 
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {item.flag}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          <div className="text-[10px] font-bold text-slate-400 text-right uppercase hidden xs:block">{t.creci}</div>
          <button 
            onClick={() => setShowAdmin(true)} 
            className="p-1.5 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
            title={t.adminPanel}
          >
            <i className="fas fa-lock text-sm"></i>
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 mt-6">
        {showAdmin ? (
          <AdminPanel 
            onClose={() => setShowAdmin(false)} 
            onResend={saveToGoogleSheets} 
          />
        ) : (
          <>
            {step > FormStep.CONSENT && step !== FormStep.SUCCESS && <StepIndicator currentStep={step} petAllowed={isPetAllowedProperty} lang={lang} />}

            <div className="bg-white rounded-3xl shadow-xl p-6 sm:p-10">
          
          {step === FormStep.CONSENT && (
            <div className="space-y-6 text-center py-4">
              <h2 className="text-2xl font-black text-slate-800">{t.consentTitle}</h2>
              <div className="space-y-4 text-slate-600 text-sm leading-relaxed text-left bg-slate-50 border border-slate-100 rounded-2xl p-5">
                <p className="font-semibold text-slate-700 text-center">
                  {t.consentDesc}
                </p>
                <div className="space-y-3 pt-1">
                  <div className="flex items-start gap-3">
                    <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                      <i className="fas fa-key text-xs"></i>
                    </div>
                    <p>
                      <strong className="text-slate-800">{t.consentItem1Title}</strong> {t.consentItem1Desc}
                    </p>
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                      <i className="fas fa-calendar-check text-xs"></i>
                    </div>
                    <p>
                      <strong className="text-slate-800">{t.consentItem2Title}</strong> {t.consentItem2Desc}
                    </p>
                  </div>
                </div>
              </div>
              <label 
                id="field_lgpdConsent"
                className={`flex items-center gap-4 p-5 rounded-2xl border cursor-pointer text-left transition-all ${
                  resErrors.lgpdConsent 
                    ? 'bg-red-50/95 border-2 border-red-500 ring-4 ring-red-200 animate-pulse' 
                    : 'bg-blue-50 border-blue-100 hover:border-blue-200'
                }`}
              >
                <input 
                  type="checkbox" 
                  checked={formData.lgpdConsent} 
                  onChange={(e) => {
                    setFormData(prev => ({ ...prev, lgpdConsent: e.target.checked }));
                    if (resErrors.lgpdConsent) {
                      setResErrors(prev => {
                        const next = { ...prev };
                        delete next.lgpdConsent;
                        return next;
                      });
                    }
                  }} 
                  className="w-6 h-6 rounded text-blue-600 cursor-pointer" 
                />
                <div className="flex-1">
                  <span className={`text-xs font-bold uppercase block ${resErrors.lgpdConsent ? 'text-red-900 font-black' : 'text-blue-900'}`}>
                    {t.consentCheck}
                  </span>
                  {resErrors.lgpdConsent && (
                    <span className="text-[10px] font-black text-red-600 mt-1 flex items-center gap-1">
                      <i className="fas fa-exclamation-triangle"></i> Informação obrigatória não marcada
                    </span>
                  )}
                </div>
              </label>
              <button 
                type="button"
                onClick={handleContinueConsent} 
                className="w-full py-5 bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white font-black rounded-2xl shadow-xl shadow-blue-200/50 transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <span>{t.consentButton}</span>
                <i className="fas fa-arrow-right text-sm"></i>
              </button>
            </div>
          )}

          {step === FormStep.RESERVATION && (
            <div className="space-y-6 animate-in slide-in-from-right-4">
              <h2 className="text-lg font-black text-slate-800 uppercase tracking-tight border-b pb-2">{t.resTitle}</h2>
              <div className="grid gap-4">
                <div 
                  id="field_propertyId"
                  className={`p-4 rounded-2xl border transition-all mb-2 ${
                    resErrors.propertyId 
                      ? 'bg-red-50/95 border-2 border-red-500 ring-4 ring-red-200 animate-pulse' 
                      : 'bg-blue-50 border-blue-100'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <label className={`text-[10px] font-black uppercase mb-1 block tracking-widest ${resErrors.propertyId ? 'text-red-700' : 'text-blue-600'}`}>
                      {t.resPropertyLabel} *
                    </label>
                    {resErrors.propertyId && (
                      <span className="text-[10px] font-black text-white bg-red-600 px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-xs">
                        <i className="fas fa-exclamation-triangle text-[9px]"></i> {resErrors.propertyId}
                      </span>
                    )}
                  </div>
                  <p className="text-[9px] text-blue-400 font-bold mb-2 italic">{t.resPropertyPlaceholder}</p>
                  <select 
                    name="propertyId" 
                    value={formData.reservation.propertyId} 
                    onChange={handleReservationChange} 
                    className={`bg-transparent border-none p-0 focus:ring-0 font-black text-sm w-full cursor-pointer uppercase ${
                      resErrors.propertyId ? 'text-red-900 font-black' : 'text-blue-800'
                    }`}
                  >
                    <option value="" disabled>{t.resPropertyPlaceholder}</option>
                    {PROPERTIES.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>

                {!isPetAllowedProperty && (
                  <div className="p-4 bg-amber-50 rounded-2xl border border-amber-200 text-xs font-bold text-amber-900 animate-in fade-in slide-in-from-top-2 flex gap-3 items-start">
                    <div className="p-1 text-amber-600 flex-shrink-0">
                      <i className="fas fa-info-circle text-lg"></i>
                    </div>
                    <div className="space-y-1">
                      <p className="font-black uppercase text-[10px] tracking-wider text-amber-800">{t.resPetWarningTitle}</p>
                      <p className="font-bold leading-normal text-amber-700">
                        {selectedProperty.id === "9" 
                          ? t.resPetWarningSunSquare
                          : t.resPetWarningOthers}
                      </p>
                    </div>
                  </div>
                )}

                <div 
                  id="field_bookingSource"
                  className={`space-y-2 p-4 rounded-2xl transition-all ${
                    resErrors.bookingSource ? 'bg-red-50/95 border-2 border-red-500 ring-4 ring-red-200 animate-pulse' : 'bg-slate-50/60 border border-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <label className={`text-[10px] font-black uppercase tracking-widest ml-1 ${resErrors.bookingSource ? 'text-red-700' : 'text-slate-500'}`}>
                      {t.resSourceLabel} *
                    </label>
                    {resErrors.bookingSource && (
                      <span className="text-[10px] font-black text-white bg-red-600 px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-xs">
                        <i className="fas fa-exclamation-triangle text-[9px]"></i> {resErrors.bookingSource}
                      </span>
                    )}
                  </div>
                  <p className="text-[9px] text-blue-600 font-bold ml-1 mb-2 italic">{t.resSourceSub}</p>
                  <div className="flex flex-wrap gap-2">
                    {['Airbnb', 'Booking.com', 'alugagoias.com.br', 'Outros'].map(opt => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => {
                          setFormData(prev => ({ ...prev, reservation: { ...prev.reservation, bookingSource: opt } }));
                          if (resErrors.bookingSource) {
                            setResErrors(prev => {
                              const next = { ...prev };
                              delete next.bookingSource;
                              return next;
                            });
                          }
                        }}
                        className={`px-4 py-2 rounded-xl border-2 text-[10px] font-bold uppercase transition-all cursor-pointer ${
                          formData.reservation.bookingSource === opt 
                            ? 'border-blue-600 bg-blue-50 text-blue-700 shadow-sm' 
                            : resErrors.bookingSource
                              ? 'border-red-400 bg-white text-red-900 hover:border-red-500 font-black'
                              : 'border-slate-100 bg-slate-50 text-slate-500 hover:border-slate-200'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                {formData.reservation.bookingSource && (
                  <div className="p-4 bg-emerald-50 rounded-2xl border border-emerald-100 text-xs font-bold text-emerald-800 animate-in fade-in slide-in-from-top-2">
                    {formData.reservation.bookingSource === 'Airbnb' ? (
                      <p>{t.resSourceAirbnbMessage}</p>
                    ) : (
                      <p>{t.resSourceOtherMessage.replace('{source}', formData.reservation.bookingSource)}</p>
                    )}
                  </div>
                )}

                <div 
                  id="field_reasonForVisit" 
                  className={`space-y-2 p-3 rounded-2xl transition-all ${
                    resErrors.reasonForVisit ? 'bg-red-50/95 border-2 border-red-500 ring-4 ring-red-200 animate-pulse' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <label className={`text-[10px] font-black uppercase tracking-widest ml-1 ${resErrors.reasonForVisit ? 'text-red-700' : 'text-slate-500'}`}>
                      {t.resReasonLabel} *
                    </label>
                    {resErrors.reasonForVisit && (
                      <span className="text-[10px] font-black text-white bg-red-600 px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-xs">
                        <i className="fas fa-exclamation-triangle text-[9px]"></i> {resErrors.reasonForVisit}
                      </span>
                    )}
                  </div>
                  <p className="text-[9px] text-blue-600 font-bold ml-1 mb-2 italic">{t.resReasonSub}</p>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { key: 'Férias/Lazer', label: t.resReasonOptionVacation },
                      { key: 'Negócios', label: t.resReasonOptionBusiness },
                      { key: 'Saúde', label: t.resReasonOptionHealth },
                      { key: 'Parentes/Amigos', label: t.resReasonOptionFriends },
                      { key: 'Eventos', label: t.resReasonOptionEvents },
                      { key: 'Outro', label: t.resReasonOptionOther }
                    ].map(opt => {
                      const isSelected = opt.key === 'Outro' ? isOtherReason : (!isOtherReason && formData.reservation.reasonForVisit === opt.key);
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            if (resErrors.reasonForVisit) {
                              setResErrors(prev => {
                                const next = { ...prev };
                                delete next.reasonForVisit;
                                return next;
                              });
                            }
                            if (opt.key === 'Outro') {
                              setIsOtherReason(true);
                              setFormData(prev => ({ ...prev, reservation: { ...prev.reservation, reasonForVisit: '' } }));
                            } else {
                              setIsOtherReason(false);
                              setFormData(prev => ({ ...prev, reservation: { ...prev.reservation, reasonForVisit: opt.key } }));
                            }
                          }}
                          className={`px-4 py-2 rounded-xl border-2 text-[10px] font-bold uppercase transition-all cursor-pointer ${
                            isSelected 
                              ? 'border-blue-600 bg-blue-50 text-blue-700 shadow-sm' 
                              : 'border-slate-100 bg-slate-50 text-slate-500 hover:border-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {isOtherReason && (
                    <div className="space-y-1 mt-2 animate-in fade-in slide-in-from-top-1">
                      <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">{t.resReasonOtherLabel}</label>
                      <input
                        type="text"
                        placeholder={t.resReasonOtherPlaceholder}
                        value={['Férias/Lazer', 'Negócios', 'Saúde', 'Parentes/Amigos', 'Eventos'].includes(formData.reservation.reasonForVisit) ? '' : formData.reservation.reasonForVisit}
                        onChange={(e) => {
                          if (resErrors.reasonForVisit) {
                            setResErrors(prev => {
                              const next = { ...prev };
                              delete next.reasonForVisit;
                              return next;
                            });
                          }
                          setFormData(prev => ({ ...prev, reservation: { ...prev.reservation, reasonForVisit: e.target.value } }));
                        }}
                        className={`w-full px-4 py-3 border rounded-xl font-bold outline-none text-slate-700 placeholder-slate-400 focus:border-blue-500 focus:bg-white transition-all text-xs ${
                          resErrors.reasonForVisit ? 'bg-red-50 border-red-400 ring-2 ring-red-100' : 'bg-slate-50 border-slate-200'
                        }`}
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div 
                    id="field_startDate" 
                    className={`space-y-1 p-2 rounded-2xl transition-all ${
                      resErrors.startDate ? 'bg-red-50/95 border-2 border-red-500 ring-4 ring-red-200 animate-pulse' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <label className={`text-[10px] font-black uppercase ml-1 ${resErrors.startDate ? 'text-red-700' : 'text-slate-500'}`}>
                        {t.resCheckinLabel} *
                      </label>
                    </div>
                    <input 
                      type="date" 
                      name="startDate" 
                      value={formData.reservation.startDate} 
                      onChange={handleReservationChange} 
                      className={`w-full px-4 py-3 border rounded-xl font-bold outline-none transition-all ${
                        resErrors.startDate 
                          ? 'bg-red-100/60 border-red-500 text-red-950 font-black' 
                          : 'bg-slate-50 border-slate-200 focus:bg-white focus:border-blue-500'
                      }`} 
                    />
                    {resErrors.startDate && (
                      <p className="text-[10px] font-black text-red-600 ml-1 flex items-center gap-1">
                        <i className="fas fa-exclamation-circle"></i> {resErrors.startDate}
                      </p>
                    )}
                  </div>
                  <div 
                    id="field_endDate" 
                    className={`space-y-1 p-2 rounded-2xl transition-all ${
                      resErrors.endDate ? 'bg-red-50/95 border-2 border-red-500 ring-4 ring-red-200 animate-pulse' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <label className={`text-[10px] font-black uppercase ml-1 ${resErrors.endDate ? 'text-red-700' : 'text-slate-500'}`}>
                        {t.resCheckoutLabel} *
                      </label>
                    </div>
                    <input 
                      type="date" 
                      name="endDate" 
                      value={formData.reservation.endDate} 
                      onChange={handleReservationChange} 
                      className={`w-full px-4 py-3 border rounded-xl font-bold outline-none transition-all ${
                        resErrors.endDate 
                          ? 'bg-red-100/60 border-red-500 text-red-950 font-black' 
                          : 'bg-slate-50 border-slate-200 focus:bg-white focus:border-blue-500'
                      }`} 
                    />
                    {resErrors.endDate && (
                      <p className="text-[10px] font-black text-red-600 ml-1 flex items-center gap-1">
                        <i className="fas fa-exclamation-circle"></i> {resErrors.endDate}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">{t.resObservationsLabel}</label>
                  <textarea
                    name="observations"
                    placeholder={t.resObservationsPlaceholder}
                    value={formData.reservation.observations}
                    onChange={handleReservationChange}
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl font-bold outline-none text-slate-700 placeholder-slate-400 focus:border-blue-500 focus:bg-white transition-all text-xs resize-none h-20"
                  />
                </div>

                <div className="p-4 bg-blue-50 rounded-2xl border border-blue-100">
                  <label className="text-[10px] font-black text-blue-600 uppercase mb-1 block">{t.resGuestsLabel}</label>
                  <select name="guestCount" value={formData.reservation.guestCount} onChange={handleReservationChange} className="bg-transparent border-none p-0 focus:ring-0 font-black text-blue-800 text-xl w-full cursor-pointer">
                    {Array.from({ length: selectedProperty.capacity || 8 }).map((_, i) => <option key={i+1} value={i+1}>{i+1} {t.resGuestsUnit}</option>)}
                  </select>
                </div>

                <div className="space-y-4 pt-4 border-t border-slate-100">
                  <div className="space-y-1">
                    <label className="flex items-center gap-3 cursor-pointer">
                      <input 
                        type="checkbox" 
                        name="hasVehicle" 
                        checked={formData.reservation.hasVehicle} 
                        onChange={handleReservationChange} 
                        className="w-5 h-5 rounded text-blue-600 focus:ring-blue-500 cursor-pointer" 
                      />
                      <span className="text-sm font-bold text-slate-700">{t.resVehicleLabel}</span>
                    </label>
                    <p className="text-[10px] text-slate-400 font-bold ml-8 italic uppercase leading-normal">
                      {t.resVehicleSub}
                    </p>
                  </div>

                  {formData.reservation.hasVehicle && (
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 animate-in fade-in slide-in-from-top-2">
                      <div className="space-y-1">
                        <label className="text-[9px] font-bold text-slate-400 uppercase ml-1">{t.resVehicleBrand}</label>
                        <input name="vehicleBrand" value={formData.reservation.vehicleBrand} onChange={handleReservationChange} placeholder="Ex: Toyota" className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold" />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[9px] font-bold text-slate-400 uppercase ml-1">{t.resVehicleModel}</label>
                        <input name="vehicleModel" value={formData.reservation.vehicleModel} onChange={handleReservationChange} placeholder="Ex: Corolla" className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold" />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[9px] font-bold text-slate-400 uppercase ml-1">{t.resVehicleColor}</label>
                        <input name="vehicleColor" value={formData.reservation.vehicleColor} onChange={handleReservationChange} placeholder="Ex: Prata" className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold" />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[9px] font-bold text-slate-400 uppercase ml-1">{t.resVehiclePlate}</label>
                        <input name="vehiclePlate" value={formData.reservation.vehiclePlate} onChange={handleReservationChange} placeholder="ABC-1234" className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold uppercase" />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Banner de resumo de erros para orientar o usuário */}
              {Object.keys(resErrors).length > 0 && (
                <div className="p-4 bg-red-50 border-2 border-red-200 rounded-2xl text-red-800 animate-in fade-in duration-200 shadow-sm space-y-2">
                  <div className="flex items-center gap-2 font-black text-xs uppercase text-red-800">
                    <i className="fas fa-exclamation-circle text-red-500 text-base animate-pulse"></i>
                    <span>{t.resErrorBannerTitle}</span>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {resErrors.propertyId && (
                      <button 
                        type="button" 
                        onClick={() => document.getElementById('field_propertyId')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                        className="px-3 py-1.5 bg-white border border-red-200 rounded-xl text-[11px] font-bold text-red-700 hover:bg-red-100 flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                      >
                        <i className="fas fa-home text-[10px]"></i> {resErrors.propertyId}
                      </button>
                    )}
                    {resErrors.bookingSource && (
                      <button 
                        type="button" 
                        onClick={() => document.getElementById('field_bookingSource')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                        className="px-3 py-1.5 bg-white border border-red-200 rounded-xl text-[11px] font-bold text-red-700 hover:bg-red-100 flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                      >
                        <i className="fas fa-globe text-[10px]"></i> {resErrors.bookingSource}
                      </button>
                    )}
                    {resErrors.startDate && (
                      <button 
                        type="button" 
                        onClick={() => document.getElementById('field_startDate')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                        className="px-3 py-1.5 bg-white border border-red-200 rounded-xl text-[11px] font-bold text-red-700 hover:bg-red-100 flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                      >
                        <i className="fas fa-calendar-alt text-[10px]"></i> {resErrors.startDate}
                      </button>
                    )}
                    {resErrors.endDate && (
                      <button 
                        type="button" 
                        onClick={() => document.getElementById('field_endDate')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                        className="px-3 py-1.5 bg-white border border-red-200 rounded-xl text-[11px] font-bold text-red-700 hover:bg-red-100 flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                      >
                        <i className="fas fa-calendar-check text-[10px]"></i> {resErrors.endDate}
                      </button>
                    )}
                    {resErrors.reasonForVisit && (
                      <button 
                        type="button" 
                        onClick={() => document.getElementById('field_reasonForVisit')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                        className="px-3 py-1.5 bg-white border border-red-200 rounded-xl text-[11px] font-bold text-red-700 hover:bg-red-100 flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                      >
                        <i className="fas fa-comment-dots text-[10px]"></i> {resErrors.reasonForVisit}
                      </button>
                    )}
                  </div>
                </div>
              )}

              <button 
                type="button"
                onClick={handleContinueReservation} 
                className="w-full py-5 bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white font-black rounded-2xl shadow-xl shadow-blue-200/50 transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <span>{t.continue}</span>
                <i className="fas fa-arrow-right text-sm"></i>
              </button>
            </div>
          )}

          {step === FormStep.MAIN_GUEST && (
            <div className="space-y-6 animate-in slide-in-from-right-4">
              <h2 className="text-lg font-black text-slate-800 uppercase border-b pb-2">{t.guestTitle}</h2>
              <div className="grid gap-4">
                <div
                  id="field_documentFile"
                  className={`p-4 rounded-2xl transition-all ${
                    guestErrors.documentFile
                      ? 'border-2 border-red-400 bg-red-50/40'
                      : 'bg-blue-50/60 border border-blue-200'
                  }`}
                >
                  <FileUpload
                    id="doc_main"
                    label={`${t.guestDocUpload} *`}
                    hint={t.docAutoExtractHint}
                    value={formData.mainGuest.documentFile}
                    hasError={!!guestErrors.documentFile}
                    isExtracting={extractingMainDoc}
                    extractFeedback={mainDocFeedback}
                    onFileSelect={handleUpload('main')}
                    lang={lang}
                  />
                  {guestErrors.documentFile && (
                    <p className="text-[10px] font-bold text-red-500 mt-1.5 flex items-center gap-1">
                      <i className="fas fa-exclamation-circle"></i> {guestErrors.documentFile}
                    </p>
                  )}
                </div>

                <div id="field_fullName" className="space-y-1">
                  <input 
                    name="fullName" 
                    value={formData.mainGuest.fullName} 
                    onChange={handleMainGuestChange} 
                    placeholder={`${t.guestFullName} *`} 
                    className={`w-full px-4 py-3 border rounded-xl font-bold uppercase placeholder:text-slate-300 transition-all ${
                      guestErrors.fullName ? 'bg-red-50 border-red-400 ring-2 ring-red-100 text-red-900' : 'bg-slate-50 border-slate-200'
                    }`} 
                  />
                  {guestErrors.fullName && <p className="text-[10px] font-bold text-red-500 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {guestErrors.fullName}</p>}
                </div>
                
                <div className="grid grid-cols-2 gap-4">
                  <div id="field_cpf" className="space-y-1">
                    <input 
                      name="cpf" 
                      value={formData.mainGuest.cpf} 
                      onChange={handleMainGuestChange} 
                      placeholder={`${t.guestCpf} *`} 
                      className={`w-full px-4 py-3 border rounded-xl font-bold transition-all ${
                        guestErrors.cpf ? 'bg-red-50 border-red-400 ring-2 ring-red-100 text-red-900' : 'bg-slate-50 border-slate-200'
                      }`} 
                    />
                    {guestErrors.cpf && <p className="text-[10px] font-bold text-red-500 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {guestErrors.cpf}</p>}
                  </div>
                  <div id="field_rg" className="space-y-1">
                    <input name="rg" value={formData.mainGuest.rg} onChange={handleMainGuestChange} placeholder={t.guestRg} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl font-bold" />
                  </div>
                </div>

                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200">
                  <label className="text-[10px] font-black text-slate-400 uppercase mb-1 block tracking-widest">{t.guestMaritalStatus}</label>
                  <select 
                    name="maritalStatus" 
                    value={formData.mainGuest.maritalStatus} 
                    onChange={handleMainGuestChange} 
                    className="bg-transparent border-none p-0 focus:ring-0 font-black text-slate-700 text-sm w-full cursor-pointer"
                  >
                    <option value="">{t.guestMaritalPlaceholder}</option>
                    {[
                      { key: 'Solteiro(a)', label: t.guestMaritalSingle },
                      { key: 'Casado(a)', label: t.guestMaritalMarried },
                      { key: 'União Estável', label: t.guestMaritalStable },
                      { key: 'Divorciado(a)', label: t.guestMaritalDivorced },
                      { key: 'Viúvo(a)', label: t.guestMaritalWidowed }
                    ].map(opt => (
                      <option key={opt.key} value={opt.key}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                <input name="profession" value={formData.mainGuest.profession} onChange={handleMainGuestChange} placeholder={t.guestProfession} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl font-bold uppercase" />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <input name="email" value={formData.mainGuest.email} onChange={handleMainGuestChange} placeholder={t.guestEmail} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl font-bold" />
                  <div id="field_phone" className="space-y-1">
                    <input 
                      name="phone" 
                      value={formData.mainGuest.phone} 
                      onChange={handleMainGuestChange} 
                      placeholder={`${t.guestPhone} *`} 
                      className={`w-full px-4 py-3 border rounded-xl font-bold transition-all ${
                        guestErrors.phone ? 'bg-red-50 border-red-400 ring-2 ring-red-100 text-red-900' : 'bg-slate-50 border-slate-200'
                      }`} 
                    />
                    {guestErrors.phone && <p className="text-[10px] font-bold text-red-500 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {guestErrors.phone}</p>}
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 p-5 rounded-2xl space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <i className="fas fa-map-marked-alt text-blue-600"></i> {t.guestAddressSection}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div id="field_addressZipCode" className="md:col-span-2 space-y-1">
                      <label className={`text-[10px] font-bold uppercase ml-1 ${guestErrors.addressZipCode ? 'text-red-600 font-black' : 'text-slate-400'}`}>{t.guestZipCode} *</label>
                      <div className="relative flex gap-2">
                        <input 
                          name="addressZipCode" 
                          value={formData.mainGuest.addressZipCode || ''} 
                          onChange={(e) => {
                            handleMainGuestChange(e);
                            if (e.target.value.replace(/\D/g, '').length === 8) {
                              lookupCep(e.target.value);
                            }
                          }} 
                          placeholder="00000-000" 
                          className={`w-full px-4 py-2.5 bg-white border rounded-xl font-bold text-sm transition-all ${
                            guestErrors.addressZipCode ? 'border-red-400 ring-2 ring-red-100 bg-red-50/50' : 'border-slate-200'
                          }`} 
                        />
                        <button 
                          type="button"
                          onClick={() => lookupCep(formData.mainGuest.addressZipCode || '')}
                          disabled={searchingCep}
                          className="px-4 bg-blue-600 hover:bg-blue-700 text-white font-black text-[10px] rounded-xl shadow-md transition-all flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap uppercase cursor-pointer"
                        >
                          {searchingCep ? <i className="fas fa-spinner fa-spin"></i> : <i className="fas fa-search"></i>}
                          {t.guestZipSearch}
                        </button>
                      </div>
                      {guestErrors.addressZipCode && <p className="text-[10px] font-bold text-red-500 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {guestErrors.addressZipCode}</p>}
                      {cepError && <span className="text-[10px] font-bold text-red-500 ml-1 block">{cepError}</span>}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <div id="field_addressStreet" className="md:col-span-3 space-y-1">
                      <label className={`text-[10px] font-bold uppercase ml-1 ${guestErrors.addressStreet ? 'text-red-600 font-black' : 'text-slate-400'}`}>{t.guestAddressLine} *</label>
                      <input 
                        name="addressStreet" 
                        value={formData.mainGuest.addressStreet || ''} 
                        onChange={handleMainGuestChange} 
                        placeholder="Rua Exemplo, 123" 
                        className={`w-full px-4 py-2.5 bg-white border rounded-xl font-bold text-sm uppercase placeholder:text-slate-300 transition-all ${
                          guestErrors.addressStreet ? 'border-red-400 ring-2 ring-red-100 bg-red-50/50' : 'border-slate-200'
                        }`} 
                      />
                      {guestErrors.addressStreet && <p className="text-[10px] font-bold text-red-500 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {guestErrors.addressStreet}</p>}
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-400 uppercase ml-1">{t.guestComplement}</label>
                      <input 
                        name="addressComplement" 
                        value={formData.mainGuest.addressComplement || ''} 
                        onChange={handleMainGuestChange} 
                        placeholder="Ap 101, Bloco B" 
                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm uppercase placeholder:text-slate-300" 
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-400 uppercase ml-1">{t.guestDistrict}</label>
                      <input 
                        name="addressDistrict" 
                        value={formData.mainGuest.addressDistrict || ''} 
                        onChange={handleMainGuestChange} 
                        placeholder="Setor Central" 
                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm uppercase placeholder:text-slate-300" 
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-400 uppercase ml-1">{t.guestCityState}</label>
                      <input 
                        name="addressCityState" 
                        value={formData.mainGuest.addressCityState || ''} 
                        onChange={handleMainGuestChange} 
                        placeholder="Goiânia - GO" 
                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl font-bold text-sm uppercase placeholder:text-slate-300" 
                      />
                    </div>
                  </div>
                </div>

                <div className="pt-2">
                  <div id="field_selfieFile" className={`p-1 rounded-2xl transition-all ${guestErrors.selfieFile ? 'border-2 border-red-400 bg-red-50/40 p-2' : ''}`}>
                    <SelfieCapture 
                      label={t.guestSelfieLabel} 
                      hint={t.guestSelfieHint}
                      onCapture={(base64) => {
                        setFormData(prev => ({ ...prev, mainGuest: { ...prev.mainGuest, selfieFile: base64 } }));
                        setGuestErrors(prev => {
                          const next = { ...prev };
                          delete next.selfieFile;
                          return next;
                        });
                      }} 
                      lang={lang}
                    />
                    {guestErrors.selfieFile && <p className="text-[10px] font-bold text-red-500 mt-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {guestErrors.selfieFile}</p>}
                  </div>
                </div>

                <div className="mt-4 pt-4 border-t border-slate-100">
                  <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-2">
                    <i className="fas fa-phone-alt"></i> {t.guestEmergencyTitle}
                  </h3>
                  <div className="grid gap-3">
                    <input name="emergencyContactName" value={formData.mainGuest.emergencyContactName} onChange={handleMainGuestChange} placeholder={t.guestEmergencyName} className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg font-bold text-sm uppercase" />
                    <div className="grid grid-cols-2 gap-3">
                      <input name="emergencyContactPhone" value={formData.mainGuest.emergencyContactPhone} onChange={handleMainGuestChange} placeholder={t.guestEmergencyPhone} className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg font-bold text-sm" />
                    <div className="p-4 bg-orange-50 rounded-2xl border border-orange-100">
                      <label className="text-[9px] font-black text-orange-600 uppercase mb-1 block tracking-widest">{t.guestEmergencyRelationship}</label>
                      <select 
                        name="emergencyContactRelationship" 
                        value={formData.mainGuest.emergencyContactRelationship} 
                        onChange={handleMainGuestChange} 
                        className="bg-transparent border-none p-0 focus:ring-0 font-black text-orange-800 text-xs w-full cursor-pointer"
                      >
                        <option value="">{t.guestEmergencyRelationshipSelect}</option>
                        {[
                          { key: 'Cônjuge', label: t.guestEmergencySpouse },
                          { key: 'Filho(a)', label: t.guestEmergencyChild },
                          { key: 'Pai/Mãe', label: t.guestEmergencyParents },
                          { key: 'Irmão/Irmã', label: t.guestEmergencySibling },
                          { key: 'Amigo(a)', label: t.guestEmergencyFriend },
                          { key: 'Outro', label: t.guestEmergencyOther }
                        ].map(opt => (
                          <option key={opt.key} value={opt.key}>{opt.label}</option>
                        ))}
                      </select>
                    </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Banner de resumo de erros do titular */}
              {Object.keys(guestErrors).length > 0 && (
                <div className="p-4 bg-red-50 border-2 border-red-200 rounded-2xl text-red-800 animate-in fade-in duration-200 shadow-sm space-y-2">
                  <div className="flex items-center gap-2 font-black text-xs uppercase text-red-800">
                    <i className="fas fa-exclamation-circle text-red-500 text-base animate-pulse"></i>
                    <span>{t.guestErrorBannerTitle}</span>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {Object.entries(guestErrors).map(([key, msg]) => (
                      <button 
                        key={key}
                        type="button" 
                        onClick={() => document.getElementById(`field_${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                        className="px-3 py-1.5 bg-white border border-red-200 rounded-xl text-[11px] font-bold text-red-700 hover:bg-red-100 flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                      >
                        <i className="fas fa-exclamation text-[10px]"></i> {msg}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex gap-4">
                <button type="button" onClick={prevStep} className="flex-1 py-4 bg-slate-100 hover:bg-slate-200 font-bold rounded-xl text-slate-600 cursor-pointer">{t.back}</button>
                <button 
                  type="button"
                  onClick={handleContinueMainGuest} 
                  className="flex-[2] py-4 bg-blue-600 hover:bg-blue-700 text-white font-black rounded-xl transition-all cursor-pointer shadow-lg shadow-blue-100"
                >
                  {isPetAllowedProperty ? t.guestNextStepPet : t.guestNextStepCompanions}
                </button>
              </div>
            </div>
          )}

          {step === FormStep.PET_INFO && (
            <div className="space-y-8 animate-in slide-in-from-right-4">
              <div className="text-center space-y-2">
                <h2 className="text-2xl font-black text-slate-800">{t.petTitle}</h2>
                <p className="text-slate-400 text-xs font-bold uppercase tracking-widest">{t.petSub}</p>
              </div>

              <div className="grid grid-cols-2 gap-6">
                <button 
                  type="button"
                  onClick={() => handlePetToggle(false)}
                  className={`py-10 rounded-3xl border-4 transition-all flex flex-col items-center gap-3 ${!formData.pet.hasPet ? 'border-blue-600 bg-blue-50' : 'border-slate-100 bg-slate-50'}`}
                >
                  <div className={`w-14 h-14 rounded-full flex items-center justify-center ${!formData.pet.hasPet ? 'bg-blue-600 text-white shadow-lg' : 'bg-slate-200 text-slate-400'}`}>
                    <i className="fas fa-times text-2xl"></i>
                  </div>
                  <span className="font-black text-sm uppercase">{t.petOptionNo}</span>
                </button>

                {isPetAllowedProperty ? (
                  <button 
                    type="button"
                    onClick={() => handlePetToggle(true)}
                    className={`py-10 rounded-3xl border-4 transition-all flex flex-col items-center gap-3 ${formData.pet.hasPet ? 'border-orange-500 bg-orange-50' : 'border-slate-100 bg-slate-50'}`}
                  >
                    <div className={`w-14 h-14 rounded-full flex items-center justify-center ${formData.pet.hasPet ? 'bg-orange-500 text-white shadow-lg' : 'bg-slate-200 text-slate-400'}`}>
                      <i className="fas fa-dog text-2xl"></i>
                    </div>
                    <span className="font-black text-sm uppercase">{t.petOptionYes}</span>
                  </button>
                ) : (
                  <div 
                    className="py-10 rounded-3xl border-4 border-dashed border-red-200 bg-red-50/20 flex flex-col items-center gap-3 cursor-not-allowed opacity-60 select-none text-center px-4"
                  >
                    <div className="w-14 h-14 rounded-full flex items-center justify-center bg-red-100 text-red-500">
                      <i className="fas fa-ban text-2xl"></i>
                    </div>
                    <span className="font-black text-xs text-red-600 uppercase">{t.petNotAllowed}</span>
                  </div>
                )}
              </div>

              {formData.pet.hasPet && (
                <div className="space-y-4 p-6 bg-orange-50/50 border border-orange-100 rounded-3xl animate-in zoom-in-95">
                  <div className="p-4 bg-orange-100/50 rounded-2xl border border-orange-200">
                    <label className="text-[10px] font-black text-orange-600 uppercase mb-1 block tracking-widest">{t.petTypeLabel}</label>
                    <select 
                      name="species" 
                      value={formData.pet.species} 
                      onChange={handlePetChange} 
                      className="bg-transparent border-none p-0 focus:ring-0 font-black text-orange-800 text-sm w-full cursor-pointer uppercase"
                    >
                      {[
                        { key: 'Cão', label: t.petTypeDog },
                        { key: 'Gato', label: t.petTypeCat },
                        { key: 'Aves', label: t.petTypeBird },
                        { key: 'Outros', label: t.petTypeOther }
                      ].map(opt => (
                        <option key={opt.key} value={opt.key}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <input name="name" value={formData.pet.name} onChange={handlePetChange} placeholder={t.petNamePlaceholder} className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl font-bold uppercase" />
                    <input name="breed" value={formData.pet.breed} onChange={handlePetChange} placeholder={t.petBreedPlaceholder} className="w-full px-4 py-3 bg-white border border-slate-200 rounded-xl font-bold uppercase" />
                  </div>
                  <FileUpload id="pet_vac" label={t.petVaccineLabel} value={formData.pet.vaccineFile} onFileSelect={handleUpload('pet')} lang={lang} />
                </div>
              )}

              <div className="flex gap-4">
                <button onClick={prevStep} className="flex-1 py-4 bg-slate-100 font-bold rounded-xl text-slate-600">{t.back}</button>
                <button onClick={nextStep} className="flex-[2] py-4 bg-blue-600 text-white font-black rounded-xl">{t.guestNextStepCompanions}</button>
              </div>
            </div>
          )}

          {step === FormStep.COMPANIONS && (
            <div className="space-y-6 animate-in slide-in-from-right-4">
              <div className="space-y-1">
                <h2 className="text-lg font-black text-slate-800 uppercase border-b pb-2 flex justify-between items-center">
                  {t.compTitle} 
                  <span className="text-blue-600 text-xs font-bold">{formData.reservation.guestCount - 1} {t.compPendente}</span>
                </h2>
                <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">
                  {t.compSub.replace('{count}', formData.reservation.guestCount.toString())}
                </p>
              </div>

              {formData.reservation.guestCount > 1 ? (
                <div className="space-y-6">
                  {Array.from({ length: formData.reservation.guestCount - 1 }).map((_, idx) => {
                    const nameErr = compErrors[`comp_${idx}_name`];
                    const cpfErr = compErrors[`comp_${idx}_cpf`];
                    const rgErr = compErrors[`comp_${idx}_rg`];
                    const emailErr = compErrors[`comp_${idx}_email`];
                    const phoneErr = compErrors[`comp_${idx}_phone`];
                    const docErr = compErrors[`comp_${idx}_documentFile`];

                    return (
                      <div key={idx} className="p-5 bg-slate-50 rounded-3xl border-2 border-slate-100 space-y-4 relative overflow-hidden">
                        <div className="absolute top-0 left-0 bg-blue-600 text-white text-[9px] font-black px-3 py-1 rounded-br-xl uppercase">
                          {t.compGuestLabel} {idx + 2}
                        </div>
                        <div className="pt-4 grid gap-3">
                          <div
                            id={`field_comp_${idx}_documentFile`}
                            className={`p-3 rounded-2xl transition-all ${
                              docErr
                                ? 'bg-red-50/95 border-2 border-red-500 ring-4 ring-red-200 animate-pulse'
                                : 'bg-blue-50/60 border border-blue-200'
                            }`}
                          >
                            <FileUpload
                              id={`doc_comp_${idx}`}
                              label={`${t.compDocUpload} *`}
                              hint={t.docAutoExtractHint}
                              value={formData.companions[idx]?.documentFile}
                              hasError={!!docErr}
                              isExtracting={!!extractingCompDocs[idx]}
                              extractFeedback={compDocFeedback[idx] || null}
                              onFileSelect={handleUpload('companion', idx)}
                              lang={lang}
                            />
                            {docErr && (
                              <p className="text-[10px] font-black text-red-600 mt-1.5 flex items-center gap-1">
                                <i className="fas fa-exclamation-circle"></i> {docErr}
                              </p>
                            )}
                          </div>

                          <div id={`field_comp_${idx}_name`} className="space-y-1">
                            <label className={`text-[9px] font-black uppercase ml-1 ${nameErr ? 'text-red-600' : 'text-slate-400'}`}>{t.guestFullName} *</label>
                            <input 
                              placeholder={`${t.guestFullName} *`} 
                              value={formData.companions[idx]?.name || ''} 
                              onChange={(e) => handleCompanionChange(idx, 'name', e.target.value)} 
                              className={`w-full px-4 py-2.5 border rounded-xl text-xs font-bold uppercase focus:ring-2 outline-none placeholder:text-slate-300 transition-all ${
                                nameErr
                                  ? 'bg-red-50 border-2 border-red-500 ring-2 ring-red-200 text-red-900'
                                  : 'bg-white border-slate-200 focus:ring-blue-100'
                              }`} 
                            />
                            {nameErr && <p className="text-[10px] font-bold text-red-600 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {nameErr}</p>}
                          </div>
                          
                          <div className="grid grid-cols-2 gap-3">
                            <div id={`field_comp_${idx}_cpf`} className="space-y-1">
                              <label className={`text-[9px] font-black uppercase ml-1 ${cpfErr ? 'text-red-600' : 'text-slate-400'}`}>{t.guestCpf} *</label>
                              <input 
                                placeholder={`${t.guestCpf} *`} 
                                value={formData.companions[idx]?.cpf || ''} 
                                onChange={(e) => handleCompanionChange(idx, 'cpf', e.target.value)} 
                                className={`w-full px-4 py-2.5 border rounded-xl text-xs font-bold focus:ring-2 outline-none placeholder:text-slate-300 transition-all ${
                                  cpfErr
                                    ? 'bg-red-50 border-2 border-red-500 ring-2 ring-red-200 text-red-900'
                                    : 'bg-white border-slate-200 focus:ring-blue-100'
                                }`} 
                              />
                              {cpfErr && <p className="text-[10px] font-bold text-red-600 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {cpfErr}</p>}
                            </div>
                            
                            <div id={`field_comp_${idx}_rg`} className="space-y-1">
                              <label className={`text-[9px] font-black uppercase ml-1 ${rgErr ? 'text-red-600' : 'text-slate-400'}`}>{t.guestRg} *</label>
                              <input 
                                placeholder={`${t.guestRg} *`} 
                                value={formData.companions[idx]?.rg || ''} 
                                onChange={(e) => handleCompanionChange(idx, 'rg', e.target.value)} 
                                className={`w-full px-4 py-2.5 border rounded-xl text-xs font-bold uppercase focus:ring-2 outline-none placeholder:text-slate-300 transition-all ${
                                  rgErr
                                    ? 'bg-red-50 border-2 border-red-500 ring-2 ring-red-200 text-red-900'
                                    : 'bg-white border-slate-200 focus:ring-blue-100'
                                }`} 
                              />
                              {rgErr && <p className="text-[10px] font-bold text-red-600 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {rgErr}</p>}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div id={`field_comp_${idx}_email`} className="space-y-1">
                              <label className={`text-[9px] font-black uppercase ml-1 ${emailErr ? 'text-red-600' : 'text-slate-400'}`}>{t.guestEmail} *</label>
                              <input 
                                type="email"
                                placeholder={`${t.guestEmail} *`} 
                                value={formData.companions[idx]?.email || ''} 
                                onChange={(e) => handleCompanionChange(idx, 'email', e.target.value)} 
                                className={`w-full px-4 py-2.5 border rounded-xl text-xs font-bold focus:ring-2 outline-none placeholder:text-slate-300 transition-all ${
                                  emailErr
                                    ? 'bg-red-50 border-2 border-red-500 ring-2 ring-red-200 text-red-900'
                                    : 'bg-white border-slate-200 focus:ring-blue-100'
                                }`} 
                              />
                              {emailErr && <p className="text-[10px] font-bold text-red-600 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {emailErr}</p>}
                            </div>

                            <div id={`field_comp_${idx}_phone`} className="space-y-1">
                              <label className={`text-[9px] font-black uppercase ml-1 ${phoneErr ? 'text-red-600' : 'text-slate-400'}`}>{t.guestPhone} *</label>
                              <input 
                                placeholder={`${t.guestPhone} *`} 
                                value={formData.companions[idx]?.phone || ''} 
                                onChange={(e) => handleCompanionChange(idx, 'phone', e.target.value)} 
                                className={`w-full px-4 py-2.5 border rounded-xl text-xs font-bold focus:ring-2 outline-none placeholder:text-slate-300 transition-all ${
                                  phoneErr
                                    ? 'bg-red-50 border-2 border-red-500 ring-2 ring-red-200 text-red-900'
                                    : 'bg-white border-slate-200 focus:ring-blue-100'
                                }`} 
                              />
                              {phoneErr && <p className="text-[10px] font-bold text-red-600 ml-1 flex items-center gap-1"><i className="fas fa-exclamation-circle"></i> {phoneErr}</p>}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-12 text-center text-slate-400 bg-slate-50 rounded-3xl border-2 border-dashed border-slate-200">
                  <i className="fas fa-user text-3xl mb-3 block opacity-20"></i>
                  <p className="font-bold text-xs uppercase">{t.compIndividualTitle} ({t.compIndividualText})</p>
                </div>
              )}

              {Object.keys(compErrors).length > 0 && (
                <div className="p-4 bg-red-50 border-2 border-red-200 rounded-2xl text-red-800 animate-in fade-in duration-200 shadow-sm space-y-2">
                  <div className="flex items-center gap-2 font-black text-xs uppercase text-red-800">
                    <i className="fas fa-exclamation-circle text-red-500 text-base animate-pulse"></i>
                    <span>{t.compErrorBannerTitle}</span>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {Object.entries(compErrors).map(([key, msg]) => {
                      const match = key.match(/^comp_(\d+)_/);
                      const guestNum = match ? parseInt(match[1], 10) + 2 : '';
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => document.getElementById(`field_${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                          className="px-3 py-1.5 bg-white border border-red-200 rounded-xl text-[11px] font-bold text-red-700 hover:bg-red-100 flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                        >
                          <i className="fas fa-exclamation text-[10px]"></i>
                          {guestNum ? `${t.compGuestLabel} ${guestNum}: ` : ''}{msg}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex gap-4 pt-4">
                <button type="button" onClick={prevStep} className="flex-1 py-4 bg-slate-100 hover:bg-slate-200 font-bold rounded-2xl text-slate-600 cursor-pointer">{t.back}</button>
                <button 
                  type="button"
                  onClick={finalizeProcess} 
                  disabled={loading} 
                  className="flex-[2] py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-2xl shadow-xl shadow-emerald-100 flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-30 cursor-pointer"
                >
                  {loading ? <i className="fas fa-spinner fa-spin text-xl"></i> : <i className="fas fa-check-circle text-xl"></i>}
                  {loading ? t.processing : t.compFinishButton}
                </button>
              </div>
              
              {formData.reservation.guestCount > 1 && Array.from({ length: formData.reservation.guestCount - 1 }).some((_, i) => {
                const companion = formData.companions[i];
                return !companion?.name || !companion?.rg || !companion?.cpf || !companion?.email || !companion?.phone || !companion?.documentFile;
              }) && (
                <p className="text-[10px] text-red-500 font-black text-center uppercase animate-pulse">
                  {t.compErrorAlert}
                </p>
              )}
            </div>
          )}

          {step === FormStep.SUCCESS && (
            <div className="text-center py-12 space-y-6">
              <div className="w-20 h-20 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-3xl shadow-inner"><i className="fas fa-check"></i></div>
              <div className="space-y-2">
                <h2 className="text-2xl font-black text-slate-800 uppercase tracking-tight">{t.successTitle}</h2>
                <p className="text-slate-500 text-sm">{t.successText}</p>
              </div>
              <button onClick={() => window.location.reload()} className="px-12 py-5 bg-slate-800 text-white font-black rounded-2xl shadow-xl active:scale-95 transition-all">{t.successButton}</button>
            </div>
          )}
            </div>
          </>
        )}
      </main>

      <footer className="w-full max-w-2xl mx-auto px-4 py-8 mt-auto border-t border-slate-200">
        <div className="text-center space-y-2">
          <p className="text-slate-800 font-black text-sm uppercase">{t.realtorSubtitle}: WELLINGTON RODOVALHO FONSECA</p>
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            <span>CAEPF: 269.462.701/001-49</span>
            <span>CRECI: CRECI-GO 42695</span>
            <span>CNAI: 54826</span>
            <span>|</span>
            <button 
              onClick={() => setShowAdmin(true)} 
              className="hover:text-slate-800 hover:underline transition-all cursor-pointer font-black"
            >
              {t.adminPanel}
            </button>
          </div>
          <div className="pt-4 flex flex-col items-center gap-2">
            <a href="https://www.alugagoias.com.br" target="_blank" rel="noopener noreferrer" className="text-blue-600 font-bold text-xs hover:underline flex items-center gap-2">
              <i className="fas fa-globe"></i> www.alugagoias.com.br
            </a>
            <div className="flex gap-6">
              <a href="https://wa.me/5562991514568" target="_blank" rel="noopener noreferrer" className="text-emerald-600 font-bold text-xs hover:underline flex items-center gap-2">
                <i className="fab fa-whatsapp"></i> 62 99151-4568
              </a>
              <a href="mailto:contato@alugagoias.com.br" className="text-slate-600 font-bold text-xs hover:underline flex items-center gap-2">
                <i className="fas fa-envelope"></i> contato@alugagoias.com.br
              </a>
            </div>
          </div>
        </div>
      </footer>

      {/* Balão Avisando Informações Necessárias Pendentes */}
      {validationBalloon.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div 
            className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl border-2 border-red-500 overflow-hidden animate-in zoom-in-95 duration-200"
            role="alert"
          >
            {/* Cabeçalho do Balão */}
            <div className="bg-gradient-to-r from-red-600 via-rose-600 to-red-700 p-5 text-white flex items-center justify-between shadow-md">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/20 flex items-center justify-center text-xl shadow-inner">
                  <i className="fas fa-exclamation-triangle animate-bounce"></i>
                </div>
                <div>
                  <span className="text-[9px] font-black tracking-widest uppercase bg-white/20 px-2 py-0.5 rounded-full inline-block mb-0.5">
                    Aviso do Sistema
                  </span>
                  <h3 className="text-sm sm:text-base font-black leading-tight">
                    {validationBalloon.title}
                  </h3>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setValidationBalloon(prev => ({ ...prev, isOpen: false }))}
                className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center transition-colors text-white font-black cursor-pointer"
                title="Fechar balão"
              >
                <i className="fas fa-times text-sm"></i>
              </button>
            </div>

            {/* Conteúdo do Balão */}
            <div className="p-6 space-y-4">
              <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-start gap-3">
                <div className="w-8 h-8 rounded-full bg-red-100 text-red-600 flex items-center justify-center flex-shrink-0 text-base font-bold">
                  <i className="fas fa-info-circle"></i>
                </div>
                <div>
                  <p className="text-xs font-black text-red-950 uppercase tracking-wide">
                    Ação necessária para prosseguir:
                  </p>
                  <p className="text-xs font-bold text-red-800 leading-relaxed mt-0.5">
                    {validationBalloon.message}
                  </p>
                </div>
              </div>

              {/* Lista dos campos pendentes */}
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                  Clique no item para ir diretamente ao campo:
                </p>
                {validationBalloon.items.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setValidationBalloon(prev => ({ ...prev, isOpen: false }));
                      const elem = document.getElementById(item.fieldElementId);
                      if (elem) {
                        elem.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        const input = elem.querySelector('input, select, textarea, button') as HTMLElement | null;
                        if (input) input.focus();
                      }
                    }}
                    className="w-full p-3.5 bg-red-50/70 hover:bg-red-100 border border-red-200 hover:border-red-400 rounded-2xl flex items-center justify-between text-left transition-all group cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="w-6 h-6 rounded-full bg-red-600 text-white text-[11px] font-black flex items-center justify-center flex-shrink-0 shadow-xs">
                        {index + 1}
                      </span>
                      <div>
                        <span className="text-xs font-black text-red-950 group-hover:underline block">
                          {item.label}
                        </span>
                        {item.description && (
                          <span className="text-[10px] text-red-700 font-medium block">
                            {item.description}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-red-700 bg-white px-2.5 py-1 rounded-xl border border-red-200 flex items-center gap-1 group-hover:bg-red-600 group-hover:text-white transition-colors flex-shrink-0 ml-2">
                      Preencher <i className="fas fa-arrow-right text-[8px]"></i>
                    </span>
                  </button>
                ))}
              </div>

              {/* Botões de Ação do Balão */}
              <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setValidationBalloon(prev => ({ ...prev, isOpen: false }));
                    if (validationBalloon.items.length > 0) {
                      const firstElem = document.getElementById(validationBalloon.items[0].fieldElementId);
                      if (firstElem) {
                        firstElem.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        const input = firstElem.querySelector('input, select, textarea, button') as HTMLElement | null;
                        if (input) input.focus();
                      }
                    }
                  }}
                  className="flex-1 py-3.5 bg-red-600 hover:bg-red-700 active:scale-[0.98] text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-lg shadow-red-200 flex items-center justify-center gap-2 cursor-pointer transition-all"
                >
                  <i className="fas fa-edit"></i>
                  Preencher Campos Destacados
                </button>
                <button
                  type="button"
                  onClick={() => setValidationBalloon(prev => ({ ...prev, isOpen: false }))}
                  className="py-3.5 px-6 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs uppercase rounded-2xl transition-all cursor-pointer"
                >
                  Entendi
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
