.text
sum:
    move  $v0, $zero
next:
    lw    $t0, 0($a0)
    addiu $a1, $a1, -1
    addiu $a0, $a0, 4
    addu  $v0, $v0, $t0
    bgtz  $a1, next
    jr    $ra
