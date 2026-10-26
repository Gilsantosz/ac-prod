import {useEffect,useState} from 'react';
export function useDebouncedLogSearch(value) {
  const [settled,setSettled]=useState(value);
  useEffect(()=>{const timer=setTimeout(()=>setSettled(value),350);return()=>clearTimeout(timer);},[value]);
  return settled;
}
