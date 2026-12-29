import { FullFormData, PROPERTIES } from '../types';

export interface ExtractedDocumentData {
  readable: boolean;
  documentType?: string;
  fullName?: string;
  cpf?: string;
  rg?: string;
  nationality?: string;
  addressStreet?: string;
  addressDistrict?: string;
  addressCityState?: string;
  addressZipCode?: string;
}

export const extractDocumentData = async (fileDataUrl: string): Promise<ExtractedDocumentData> => {
  const response = await fetch('/api/extract-document', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileDataUrl }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Não foi possível ler os dados do documento.');
  }

  return payload as ExtractedDocumentData;
};

export const generateContract = async (data: FullFormData): Promise<string> => {
  const property = PROPERTIES.find((p) => p.id === data.reservation.propertyId) || PROPERTIES[0];

  const petClause = property.petAllowed
    ? data.pet.hasPet
      ? `CLÁUSULA SOBRE ANIMAIS: Autorizada a permanência do animal doméstico: ${data.pet.name}, ${data.pet.species}, ${data.pet.breed}. O locatário assume total responsabilidade por danos.`
      : 'CLÁUSULA SOBRE ANIMAIS: O imóvel permite pets, mas o locatário informou que não trará nenhum.'
    : 'CLÁUSULA SOBRE ANIMAIS: É proibida a permanência de animais no imóvel.';

  const vehicleClause = data.reservation.hasVehicle
    ? `VEÍCULO: O locatário utilizará veículo próprio: Marca: ${data.reservation.vehicleBrand}, Modelo: ${data.reservation.vehicleModel}, Cor: ${data.reservation.vehicleColor}, Placa: ${data.reservation.vehiclePlate}.`
    : 'VEÍCULO: O locatário declarou que não utilizará veículo próprio.';

  const prompt = `
    Escreva um CONTRATO DE LOCAÇÃO POR TEMPORADA formal.
    LOCADOR: ${property.ownerName}, CPF: ${property.ownerCpf}, ${property.ownerStatus}, ${property.ownerProfession}.
    LOCATÁRIO: ${data.mainGuest.fullName}, CPF: ${data.mainGuest.cpf}, RG: ${data.mainGuest.rg}, Residente em: ${data.mainGuest.address}.
    IMÓVEL: ${property.name} em ${property.address}.
    PERÍODO: De ${data.reservation.startDate} a ${data.reservation.endDate}.
    VALOR: R$ ${data.reservation.totalValue.toFixed(2)}.
    HÓSPEDES: ${data.reservation.guestCount} pessoa(s). Acompanhantes: ${data.companions.map((c) => c.name).join(', ') || 'Nenhum'}.
    CONTATO DE EMERGÊNCIA: ${data.mainGuest.emergencyContactName || 'N/A'}, Tel: ${data.mainGuest.emergencyContactPhone || 'N/A'}, Parentesco: ${data.mainGuest.emergencyContactRelationship || 'N/A'}.
    
    ${petClause}
    ${vehicleClause}
    
    REGRAS:
    - Retorne APENAS o texto do contrato.
    - NÃO use markdown (asteriscos, hashtags, negrito).
    - Use numeração simples para cláusulas.
    - Mencione Wellington Rodovalho Fonseca como corretor intermediário.
  `;

  const response = await fetch('/api/generate-contract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.contractText) {
    throw new Error(payload?.error || 'Erro na comunicação com a IA');
  }

  return payload.contractText;
};
