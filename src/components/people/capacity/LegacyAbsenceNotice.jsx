import { Link } from "react-router-dom";
import { Notice } from "@/components/people/PeopleShared";

// Aviso das telas antigas durante a transição da etapa 3: o que for lançado aqui é copiado para o calendário novo.
export default function LegacyAbsenceNotice() {
  return (
    <Notice title="Novo: Calendário de ausências">
      <p>
        Faltas, atrasos, atestados e férias agora também ficam no{" "}
        <Link className="font-semibold underline" to="/capacidade-turno?aba=ausencias">calendário de ausências da Capacidade do turno</Link>,
        que mostra quantas peças cada ausência custa. O que for lançado aqui é copiado para lá automaticamente.
      </p>
    </Notice>
  );
}
